export const PRIVACY_CONSENT_VERSION = "dpdp-2026-v1";

/** Maximum width (px) for public photo derivatives (1 GB Supabase storage amendment). */
export const DERIVATIVE_MAX_WIDTH_PX = 1280;

/** Target maximum size (~150 KB) for public photo derivatives. */
export const DERIVATIVE_TARGET_BYTES = 150 * 1024;

/** Retention periods before deleting original high-res files (keeping hashes and metadata). */
export const RETENTION_REJECTED_DAYS = 90;
export const RETENTION_DRAFT_DAYS = 30;

/** Supabase free-tier storage ceiling (1 GB). */
export const SUPABASE_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024;
