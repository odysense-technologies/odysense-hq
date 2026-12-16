import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { mfaFactor, mfaSession } from "../db/schema";
import { env } from "../env";
import { decrypt, encrypt } from "./crypto";
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS, newTotpSecret, otpauthUri, verifyTotp } from "./totp";

export async function getFactor(db: Db, userId: string) {
  const [row] = await db.select().from(mfaFactor).where(eq(mfaFactor.userId, userId));
  return row ?? null;
}

/** Creates (or replaces) an unconfirmed secret. Refused once a factor is confirmed. */
export async function beginEnrollment(db: Db, userId: string, label: string) {
  const existing = await getFactor(db, userId);
  if (existing?.confirmedAt) throw new Error("An authenticator is already set up");
  const secret = newTotpSecret();
  const secretEnc = encrypt(secret, env().ENCRYPTION_KEY);
  await db
    .insert(mfaFactor)
    .values({ userId, secretEnc })
    .onConflictDoUpdate({ target: mfaFactor.userId, set: { secretEnc, failedAttempts: 0, lockedUntil: null, lastUsedStep: 0 } });
  return { secret, uri: otpauthUri(secret, label) };
}

export type CodeResult = { ok: true } | { ok: false; reason: "no-factor" | "locked" | "invalid"; lockedUntil?: Date };

/** Checks a code against the owner's factor with replay protection and lockout. */
export async function checkCode(db: Db, userId: string, code: string, now = new Date()): Promise<CodeResult> {
  const f = await getFactor(db, userId);
  if (!f) return { ok: false, reason: "no-factor" };
  if (f.lockedUntil && f.lockedUntil > now) return { ok: false, reason: "locked", lockedUntil: f.lockedUntil };
  const secret = decrypt(f.secretEnc, env().ENCRYPTION_KEY);
  const step = verifyTotp(secret, code, f.lastUsedStep, now.getTime());
  if (step === null) {
    const failed = f.failedAttempts + 1;
    const lockedUntil = failed >= MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + LOCKOUT_MINUTES * 60_000) : null;
    await db
      .update(mfaFactor)
      .set({ failedAttempts: lockedUntil ? 0 : failed, lockedUntil })
      .where(eq(mfaFactor.userId, userId));
    return lockedUntil ? { ok: false, reason: "locked", lockedUntil } : { ok: false, reason: "invalid" };
  }
  await db
    .update(mfaFactor)
    .set({ lastUsedStep: step, failedAttempts: 0, lockedUntil: null, confirmedAt: f.confirmedAt ?? now })
    .where(eq(mfaFactor.userId, userId));
  return { ok: true };
}

export async function markSessionVerified(db: Db, sessionId: string) {
  await db
    .insert(mfaSession)
    .values({ sessionId, verifiedAt: new Date() })
    .onConflictDoUpdate({ target: mfaSession.sessionId, set: { verifiedAt: new Date() } });
}

export async function isSessionVerified(db: Db, sessionId: string) {
  const [row] = await db.select().from(mfaSession).where(eq(mfaSession.sessionId, sessionId));
  return Boolean(row);
}
