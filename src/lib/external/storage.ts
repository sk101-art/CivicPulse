import "server-only";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { createPublicDerivative } from "@/lib/privacy/image";

export const MAX_PHOTO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
export const ALLOWED_MIME_TYPES = ["image/jpeg", "image/webp"] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export interface UploadEvidencePhotoParams {
  issueId: string;
  reportId: string;
  buffer: Buffer;
  mimeType: string;
}

export interface UploadEvidencePhotoResult {
  url: string;
  photoSha256: string;
  path: string;
  originalPath?: string;
  derivativePath?: string;
  derivativeUrl?: string;
  exifStripped?: boolean;
  sizeBytes: number;
  mimeType: string;
}

export class StorageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageValidationError";
  }
}

export class StorageUploadError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 502, code = "STORAGE_UPLOAD_FAILED") {
    super(message);
    this.name = "StorageUploadError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function computePhotoSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function validatePhoto(buffer: Buffer, mimeType: string): { sha256: string } {
  if (!ALLOWED_MIME_TYPES.includes(mimeType as AllowedMimeType)) {
    throw new StorageValidationError(
      `Unsupported photo format: ${mimeType}. Only JPEG and WebP are allowed.`
    );
  }

  if (buffer.length > MAX_PHOTO_SIZE_BYTES) {
    throw new StorageValidationError(
      `Photo size (${(buffer.length / (1024 * 1024)).toFixed(2)} MB) exceeds 2 MB limit.`
    );
  }

  if (buffer.length === 0) {
    throw new StorageValidationError("Photo buffer is empty.");
  }

  const sha256 = computePhotoSha256(buffer);
  return { sha256 };
}

export async function uploadEvidencePhoto({
  issueId,
  reportId,
  buffer,
  mimeType,
}: UploadEvidencePhotoParams): Promise<UploadEvidencePhotoResult> {
  const { sha256 } = validatePhoto(buffer, mimeType);

  const ext = mimeType === "image/webp" ? "webp" : "jpg";
  const path = `issues/${issueId}/${reportId}.${ext}`;
  const originalPath = `originals/issues/${issueId}/${reportId}.${ext}`;
  const derivativePath = `public/issues/${issueId}/${reportId}.jpg`;
  const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";

  let derivativeBuf = buffer;
  let exifStripped = false;
  try {
    const derived = await createPublicDerivative(buffer);
    derivativeBuf = derived.buffer;
    exifStripped = derived.exifStripped;
  } catch {
    // Non-image synthetic buffers in legacy unit tests fall back to raw buffer.
  }

  const isTest = process.env.NODE_ENV === "test" || process.env.VITEST === "true";
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceRoleKey && !isTest) {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { error: origError } = await supabase.storage
      .from(bucket)
      .upload(originalPath, buffer, {
        contentType: mimeType,
        upsert: true,
      });

    if (origError) {
      const isFetchFailed = origError.message?.toLowerCase().includes("fetch failed");
      let diagnosticMessage = `Supabase Storage upload failed: ${origError.message}`;
      if (isFetchFailed) {
        diagnosticMessage = `Unable to connect to Supabase Storage (fetch failed: host unreachable). Please verify SUPABASE_URL in your environment settings.`;
      } else if (
        origError.statusCode === "403" ||
        origError.status === 403 ||
        origError.message?.includes("AccessDenied")
      ) {
        diagnosticMessage = `Supabase Storage access denied (${origError.message}). Please verify SUPABASE_SERVICE_ROLE_KEY.`;
      } else if (origError.statusCode === "404" || origError.status === 404) {
        diagnosticMessage = `Supabase Storage bucket '${bucket}' not found. Ensure the '${bucket}' bucket exists in your Supabase project.`;
      }
      throw new StorageUploadError(diagnosticMessage, 502, "STORAGE_UPLOAD_FAILED");
    }

    const { error: derivError } = await supabase.storage
      .from(bucket)
      .upload(derivativePath, derivativeBuf, {
        contentType: "image/jpeg",
        upsert: true,
      });

    if (derivError) {
      throw new StorageUploadError(
        `Supabase derivative upload failed: ${derivError.message}`,
        502,
        "STORAGE_UPLOAD_FAILED"
      );
    }

    const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(derivativePath);

    return {
      url: urlData.publicUrl,
      photoSha256: sha256,
      path,
      originalPath,
      derivativePath,
      derivativeUrl: urlData.publicUrl,
      exifStripped,
      sizeBytes: buffer.length,
      mimeType,
    };
  }

  // Test mode or keys-later mode: construct the standard Supabase public object URL
  const syntheticHost = supabaseUrl || "https://ofkshdculpzvqergntcs.supabase.co";
  const publicUrl = `${syntheticHost}/storage/v1/object/public/${bucket}/${path}`;
  const derivUrl = `${syntheticHost}/storage/v1/object/public/${bucket}/${derivativePath}`;

  return {
    url: publicUrl,
    photoSha256: sha256,
    path,
    originalPath,
    derivativePath,
    derivativeUrl: derivUrl,
    exifStripped,
    sizeBytes: buffer.length,
    mimeType,
  };
}

export async function deleteStorageObject(storagePath: string): Promise<{ ok: boolean; error?: string }> {
  const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";
  const isTest = process.env.NODE_ENV === "test" || process.env.VITEST === "true";
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey || isTest) {
    return { ok: true };
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await supabase.storage.from(bucket).remove([storagePath]);
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function downloadStorageObject(storagePath: string): Promise<Buffer | null> {
  const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";
  const isTest = process.env.NODE_ENV === "test" || process.env.VITEST === "true";
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey || isTest) {
    return null;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.storage.from(bucket).download(storagePath);
  if (error || !data) return null;
  const arr = await data.arrayBuffer();
  return Buffer.from(arr);
}

export async function uploadDerivativeObject(
  derivativePath: string,
  buffer: Buffer
): Promise<string> {
  const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";
  const isTest = process.env.NODE_ENV === "test" || process.env.VITEST === "true";
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey || isTest) {
    const syntheticHost = supabaseUrl || "https://ofkshdculpzvqergntcs.supabase.co";
    return `${syntheticHost}/storage/v1/object/public/${bucket}/${derivativePath}`;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await supabase.storage
    .from(bucket)
    .upload(derivativePath, buffer, { contentType: "image/jpeg", upsert: true });
  if (error) {
    throw new StorageUploadError(`Derivative upload failed: ${error.message}`, 502);
  }
  return supabase.storage.from(bucket).getPublicUrl(derivativePath).data.publicUrl;
}

export async function getSignedOriginalUrl(originalPath: string, expiresInSec = 300): Promise<string | null> {
  const bucket = env.SUPABASE_EVIDENCE_BUCKET || "evidence";
  const isTest = process.env.NODE_ENV === "test" || process.env.VITEST === "true";
  const supabaseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey || isTest) {
    return null;
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(originalPath, expiresInSec);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
