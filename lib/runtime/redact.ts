// Removes secrets from anything that gets logged or stored as an event.

const SECRET_ENV_NAMES = [
  "BETTER_AUTH_SECRET",
  "ENCRYPTION_KEY",
  "RESEND_API_KEY",
  "ANTHROPIC_API_KEY",
  "WASL_SECRET",
  "WASL_WEBHOOK_SECRET",
  "SMTP_PASSWORD",
  "IMAP_PASSWORD",
  "GITHUB_TOKEN",
  "GSC_SERVICE_ACCOUNT_B64",
  "PAGESPEED_API_KEY",
  "BLOB_READ_WRITE_TOKEN",
  "CRON_SECRET",
  "WORKFLOW_APPROVAL_SECRET",
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL",
  "WEBSITE_DATABASE_URL_RO",
];

const PATTERNS: [RegExp, string][] = [
  [/sk-ant-[A-Za-z0-9_-]{10,}/g, "[REDACTED:anthropic-key]"],
  [/\bwsl_[A-Za-z0-9_-]{10,}/g, "[REDACTED:wasl-key]"],
  [/\bre_[A-Za-z0-9]{16,}/g, "[REDACTED:resend-key]"],
  [/\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/g, "[REDACTED:github-token]"],
  [/\bvercel_blob_rw_[A-Za-z0-9_]{10,}/g, "[REDACTED:blob-token]"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "[REDACTED:google-key]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED:private-key]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[REDACTED:jwt]"],
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/g, "$1[REDACTED]@"],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[REDACTED]"],
  // "password=…", "api_key: …", "token=…" in error text, URLs and query strings.
  [/\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, "$1$2[REDACTED]"],
];

function knownSecrets(env: Record<string, string | undefined>): string[] {
  return SECRET_ENV_NAMES.map((n) => env[n]).filter((v): v is string => typeof v === "string" && v.length >= 8);
}

export function redact(text: string, env: Record<string, string | undefined> = process.env): string {
  let out = text;
  for (const s of knownSecrets(env)) out = out.split(s).join("[REDACTED]");
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

export function redactDeep<T>(value: T, env: Record<string, string | undefined> = process.env): T {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redact(value, env) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, env)) as T;
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /password|secret|token|api[_-]?key|authorization/i.test(k) && typeof v === "string" ? "[REDACTED]" : redactDeep(v, env);
    }
    return out as T;
  }
  return value;
}
