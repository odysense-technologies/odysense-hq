# WASL webhook signing (spec for the WASL team)

Goal: HQ (and any other WASL customer) can prove a webhook really came from WASL and wasn't replayed.

## What WASL adds

1. **Settings → Webhook**: next to the webhook URL, a **Signing secret** that WASL generates (32 random bytes, shown as hex or
   base64url). Show it once, store it encrypted, and offer **Regenerate**. During a regeneration, sign with the new secret only.
2. On every delivery, two extra headers:
   - `X-WASL-Timestamp`: Unix time in seconds when the request is sent.
   - `X-WASL-Signature`: `sha256=` + hex of HMAC-SHA256(secret, `<timestamp>.<raw request body>`).
   - Optional, recommended: `X-WASL-Delivery`: a unique id per delivery attempt (helps support and dedupe).
3. Sign the **exact bytes** that are sent as the body (serialise once, sign that string, send that string).
4. Retry non-2xx responses with backoff (e.g. 1 min, 5 min, 30 min), re-signing with a fresh timestamp each attempt.

## Supabase Edge Function (Deno) example

```ts
async function sendSignedWebhook(url: string, secret: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${body}`));
  const signature = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-WASL-Timestamp": timestamp,
      "X-WASL-Signature": `sha256=${signature}`,
      "X-WASL-Delivery": crypto.randomUUID(),
    },
    body,
  });
}
```

## What HQ does

- Webhook URL to enter in WASL: **`https://hq.odysense.com/api/wasl/webhook`** (it answers once HQ Phase 2 is deployed and the `hq`
  DNS record exists; until then WASL deliveries would fail, so enable it when Phase 2 goes live).
- The signing secret goes into the HQ Vercel project as `WASL_WEBHOOK_SECRET` (pasted by the owner, never sent in chat).
- HQ reads the raw body, recomputes the HMAC, compares in constant time, rejects timestamps more than 5 minutes old, then
  validates the payload, dedupes by `message.id`, and accepts commands only from the owner's number.
