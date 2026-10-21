/**
 * PENDING DECISION, see docs/DECISIONS-PENDING.md
 */
export const PRODUCT_CODENAME = 'zh-ext';
export const FREE_QUOTA_WINDOW_HOURS = 5;
export const FREE_QUOTA_LOOKUPS_PER_WINDOW: number | null = null; // M1 unlimited
export const PRICING_PLAN = 'tbd';
export const AI_PROVIDER_REGION = 'tbd';
export const TELEMETRY_DEFAULT_ENABLED = false;
export const CRASH_REPORTS_DEFAULT_ENABLED = false;
export const LOGIN_PROVIDERS = ['email', 'google'] as const;
export const TTS_PROVIDER = 'browser'; // Preferred TTS provider id ('browser', 'cosyvoice', 'azure')
export const TTS_ALLOW_DEV_ONLY = true; // PENDING: must be false for store release, see D-08

/** DECIDED D-12 (2026-10-21): scanned-PDF OCR is deferred past 1.0 — keep both off. */
export const OCR_BACKEND_URL: string | null = null;
export const SCANNED_PDF_OCR_ENABLED = false;

/** PENDING: set to the production API origin when M5 is ready to ship. */
export const BACKEND_URL: string | null = null;
/** PENDING: replace with the Web OAuth client id before enabling Google login. */
export const GOOGLE_OAUTH_CLIENT_ID = 'PLACEHOLDER_GOOGLE_CLIENT_ID';
export const SYNC_ENABLED_BY_DEFAULT = false;
export const DEV_TOOLS_ENABLED = false;
export const SYNC_INTERVAL_MINUTES = 15;
export const SYNC_DEBOUNCE_SECONDS = 30;
