import crypto from "crypto";
import sharp from "sharp";
import {
  DERIVATIVE_MAX_WIDTH_PX,
  DERIVATIVE_TARGET_BYTES,
} from "../../../config/privacy";

export interface BlurRegion {
  /** Normalized 0..1 coordinates relative to image width/height. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DerivativeResult {
  buffer: Buffer;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  sizeBytes: number;
  sourceSha256: string;
  exifStripped: boolean;
}

export function computeSha256(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export async function hasExifMetadata(buffer: Buffer): Promise<boolean> {
  const meta = await sharp(buffer).metadata();
  return Boolean(meta.exif && meta.exif.length > 0);
}

/**
 * Creates a public derivative image:
 * - Strips EXIF/orientation/GPS metadata (rotates first, omits withMetadata)
 * - Resizes to max 1280px wide (without enlargement)
 * - Applies Gaussian blur to any desk-marked normalized blurRegions
 * - Compresses JPEG iteratively toward <= 150 KB
 */
export async function createPublicDerivative(
  originalBuffer: Buffer,
  options: { blurRegions?: BlurRegion[] } = {}
): Promise<DerivativeResult> {
  const sourceSha256 = computeSha256(originalBuffer);

  // Rotate according to EXIF orientation, then resize; sharp strips EXIF by default unless keepMetadata() is called.
  const pipeline = sharp(originalBuffer)
    .rotate()
    .resize({
      width: DERIVATIVE_MAX_WIDTH_PX,
      withoutEnlargement: true,
    });

  const baseBuffer = await pipeline.jpeg({ quality: 85 }).toBuffer();
  const baseMeta = await sharp(baseBuffer).metadata();
  const imgWidth = baseMeta.width ?? DERIVATIVE_MAX_WIDTH_PX;
  const imgHeight = baseMeta.height ?? 720;

  let workingBuffer = baseBuffer;
  const regions = options.blurRegions ?? [];

  if (regions.length > 0 && imgWidth > 0 && imgHeight > 0) {
    const composites: sharp.OverlayOptions[] = [];

    for (const r of regions) {
      const left = Math.max(0, Math.min(imgWidth - 1, Math.round(r.x * imgWidth)));
      const top = Math.max(0, Math.min(imgHeight - 1, Math.round(r.y * imgHeight)));
      const width = Math.max(1, Math.min(imgWidth - left, Math.round(r.width * imgWidth)));
      const height = Math.max(1, Math.min(imgHeight - top, Math.round(r.height * imgHeight)));
      if (width < 2 || height < 2) continue;

      const blurredPatch = await sharp(workingBuffer)
        .extract({ left, top, width, height })
        .blur(18)
        .toBuffer();

      composites.push({ input: blurredPatch, left, top });
    }

    if (composites.length > 0) {
      workingBuffer = await sharp(workingBuffer).composite(composites).toBuffer();
    }
  }

  let output = workingBuffer;
  for (const quality of [80, 68, 55, 42, 32]) {
    output = await sharp(workingBuffer)
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (output.length <= DERIVATIVE_TARGET_BYTES) {
      break;
    }
  }

  const outMeta = await sharp(output).metadata();
  return {
    buffer: output,
    mimeType: "image/jpeg",
    width: outMeta.width ?? imgWidth,
    height: outMeta.height ?? imgHeight,
    sizeBytes: output.length,
    sourceSha256,
    exifStripped: !(await hasExifMetadata(output)),
  };
}
