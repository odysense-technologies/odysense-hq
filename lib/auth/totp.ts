import { Secret, TOTP } from "otpauth";

export const TOTP_PERIOD = 30;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;

export function newTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

function totp(secret: string, label: string) {
  return new TOTP({
    issuer: "Odysense HQ",
    label,
    algorithm: "SHA1",
    digits: 6,
    period: TOTP_PERIOD,
    secret: Secret.fromBase32(secret),
  });
}

export function otpauthUri(secret: string, label: string): string {
  return totp(secret, label).toString();
}

export function currentStep(now = Date.now()): number {
  return Math.floor(now / 1000 / TOTP_PERIOD);
}

/**
 * Checks a 6-digit code (±1 step for clock drift). Returns the time-step the
 * code belongs to, or null. A step at or below lastUsedStep is refused, so a
 * code can't be used twice.
 */
export function verifyTotp(secret: string, code: string, lastUsedStep: number, now = Date.now()): number | null {
  const token = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(token)) return null;
  const delta = totp(secret, "x").validate({ token, window: 1, timestamp: now });
  if (delta === null) return null;
  const step = currentStep(now) + delta;
  if (step <= lastUsedStep) return null;
  return step;
}

/** Generates the code for a time (tests and the e2e helper only). */
export function totpCodeAt(secret: string, now = Date.now()): string {
  return totp(secret, "x").generate({ timestamp: now });
}
