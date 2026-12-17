// WASL API client (WhatsApp Cloud API via WASL). Docs: POST /messages-send, POST /messages-send-template.
// 60 requests/min per key; 1 credit per message; 402 = out of credits; Idempotency-Key prevents double sends.

export const DEFAULT_WASL_BASE = "https://pmtmolflfuzwqxmvvgty.supabase.co/functions/v1";

export type TemplateParam = { type: "text"; text: string };
export type TemplateComponent =
  | { type: "body"; parameters: TemplateParam[] }
  | { type: "button"; sub_type: "url"; index: string; parameters: TemplateParam[] };

export class WaslError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public windowExpired = false,
  ) {
    super(message);
  }
}

export interface WaslConfig {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export function waslConfigFromEnv(): WaslConfig | null {
  const apiKey = process.env.WASL_SECRET;
  if (!apiKey) return null;
  return { baseUrl: (process.env.WASL_API_BASE_URL || DEFAULT_WASL_BASE).replace(/\/$/, ""), apiKey };
}

async function call(cfg: WaslConfig, path: string, body: unknown, idempotencyKey: string) {
  const f = cfg.fetchImpl ?? fetch;
  const sleep = cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const max = cfg.maxRetries ?? 3;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await f(`${cfg.baseUrl}${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      if (attempt < max) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new WaslError(0, "network_error", `WASL unreachable: ${String(e)}`);
    }
    const raw = await res.text().catch(() => "");
    let json: Record<string, unknown> = {};
    try {
      json = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      json = { message: raw.slice(0, 300) };
    }
    if (res.ok) return json;
    const { code, msg } = describeError(json, res.statusText);
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < max) {
      const reset = Number(res.headers.get("x-ratelimit-reset"));
      const wait = res.status === 429 && reset ? Math.min(60_000, Math.max(1000, reset * 1000 - Date.now())) : 1000 * 2 ** attempt;
      await sleep(wait);
      continue;
    }
    const details = JSON.stringify(json.details ?? json).toLowerCase();
    throw new WaslError(res.status, code, `WASL ${res.status} ${code}: ${msg}`, details.includes("window_expired") || code.includes("window"));
  }
}

export async function sendText(cfg: WaslConfig, to: string, message: string, idempotencyKey: string) {
  const r = await call(cfg, "/messages-send", { to, message }, idempotencyKey);
  return { providerMessageId: String(r.meta_message_id ?? r.message_id ?? r.request_id ?? "") };
}

export const templateLanguage = () => process.env.WASL_TEMPLATE_LANG || "en";

export async function sendTemplate(cfg: WaslConfig, to: string, templateName: string, components: TemplateComponent[], idempotencyKey: string, languageCode = templateLanguage()) {
  const r = await call(cfg, "/messages-send-template", { to, template_name: templateName, language_code: languageCode, components }, idempotencyKey);
  return { providerMessageId: String(r.meta_message_id ?? r.message_id ?? r.request_id ?? "") };
}

/**
 * WASL (and Meta behind it) return errors in several shapes: a string `error`, a nested `error` object
 * ({ message, code, error_data: { details } }), or `details`. Pull out every readable part so logs show the real cause.
 */
export function describeError(json: Record<string, unknown>, statusText = ""): { code: string; msg: string } {
  const err = json.error;
  const nested = err && typeof err === "object" ? (err as Record<string, unknown>) : null;
  const code = typeof err === "string" ? err : String(nested?.code ?? nested?.type ?? json.code ?? "error");
  const text = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" ? JSON.stringify(v) : v === undefined || v === null ? "" : String(v));
  const parts = [
    json.message,
    nested?.message,
    nested?.error_user_msg,
    (nested?.error_data as Record<string, unknown> | undefined)?.details,
    json.details,
    json.error_description,
  ]
    .map(text)
    .map((s) => s.trim())
    .filter(Boolean);
  const unique = [...new Set(parts)];
  const msg = (unique.length ? unique.join(" | ") : JSON.stringify(json) !== "{}" ? JSON.stringify(json) : statusText || "no details").slice(0, 600);
  return { code, msg };
}

/** Splits text into WhatsApp-sized parts (4096 max) at paragraph, then line, then word boundaries. */
export function splitMessage(text: string, max = 3800): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const slice = rest.slice(0, max);
    let cut = slice.lastIndexOf("\n\n");
    if (cut < max * 0.5) cut = slice.lastIndexOf("\n");
    if (cut < max * 0.5) cut = slice.lastIndexOf(" ");
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Template variable values: Meta rejects newlines, tabs and runs of 4+ spaces inside a variable. */
export function templateText(v: string, max = 200): string {
  const clean = v.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  return (clean.length > max ? clean.slice(0, max - 1) + "…" : clean) || "-";
}
