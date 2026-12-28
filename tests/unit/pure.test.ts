import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "@/lib/auth/crypto";
import { currentStep, newTotpSecret, totpCodeAt, verifyTotp } from "@/lib/auth/totp";
import { budgetVerdict, costUsd, periodStart, pctUsed } from "@/lib/runtime/budget";
import { evaluateGuard, type GuardState } from "@/lib/runtime/guard";
import { redact, redactDeep } from "@/lib/runtime/redact";

const KEY = "a".repeat(64);

describe("crypto", () => {
  it("round-trips and detects tampering", () => {
    const c = encrypt("JBSWY3DPEHPK3PXP", KEY);
    expect(c.startsWith("v1.")).toBe(true);
    expect(decrypt(c, KEY)).toBe("JBSWY3DPEHPK3PXP");
    const parts = c.split(".");
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("AA") ? "BB" : "AA");
    expect(() => decrypt(parts.join("."), KEY)).toThrow();
    expect(() => decrypt(c, "b".repeat(64))).toThrow();
  });
});

describe("totp", () => {
  const secret = newTotpSecret();
  const now = Date.UTC(2026, 11, 16, 9, 0, 10);

  it("accepts the current code and returns its step", () => {
    expect(verifyTotp(secret, totpCodeAt(secret, now), 0, now)).toBe(currentStep(now));
  });
  it("accepts one step of drift, not two", () => {
    expect(verifyTotp(secret, totpCodeAt(secret, now - 30_000), 0, now)).toBe(currentStep(now) - 1);
    expect(verifyTotp(secret, totpCodeAt(secret, now - 90_000), 0, now)).toBeNull();
  });
  it("refuses a replayed code", () => {
    const step = verifyTotp(secret, totpCodeAt(secret, now), 0, now)!;
    expect(verifyTotp(secret, totpCodeAt(secret, now), step, now)).toBeNull();
  });
  it("refuses malformed input", () => {
    expect(verifyTotp(secret, "12345", 0, now)).toBeNull();
    expect(verifyTotp(secret, "abcdef", 0, now)).toBeNull();
  });
});

describe("budget maths", () => {
  const opus = { inputPerMtok: 4, outputPerMtok: 20, cacheReadPerMtok: 0.2, cacheWritePerMtok: 5, webSearchPer1k: 10 };
  it("prices a call", () => {
    expect(costUsd({ inputTokens: 1_000_000, outputTokens: 0 }, opus)).toBe(4);
    expect(costUsd({ inputTokens: 2000, outputTokens: 500, cacheReadTokens: 10_000, cacheWriteTokens: 1000, webSearches: 2 }, opus)).toBeCloseTo(0.008 + 0.01 + 0.002 + 0.005 + 0.02, 6);
  });
  it("finds Qatar day and month starts", () => {
    // 2026-12-01 00:30 Doha = 2026-11-30 21:30 UTC: already December in Qatar.
    const now = new Date(Date.UTC(2026, 10, 30, 21, 30));
    expect(periodStart("month", now).toISOString()).toBe("2026-11-30T21:00:00.000Z");
    expect(periodStart("day", now).toISOString()).toBe("2026-11-30T21:00:00.000Z");
    const mid = new Date(Date.UTC(2026, 11, 16, 12));
    expect(periodStart("month", mid).toISOString()).toBe("2026-11-30T21:00:00.000Z");
    expect(periodStart("day", mid).toISOString()).toBe("2026-12-15T21:00:00.000Z");
  });
  const limits = { monthlyUsd: 6, dailyUsd: 1, totalMonthlyUsd: 20, maxStepsPerRun: 30, maxToolCallsPerRun: 20, maxRunsPerDay: 20 };
  const spend = { agentMonthUsd: 1, agentDayUsd: 0.2, totalMonthUsd: 5, agentRunsToday: 0 };
  it("decides budgets: total first, then agent month, then day", () => {
    expect(budgetVerdict(limits, spend).ok).toBe(true);
    expect(budgetVerdict(limits, { ...spend, totalMonthUsd: 20 })).toMatchObject({ ok: false, scope: "total" });
    expect(budgetVerdict(limits, { ...spend, agentMonthUsd: 6 })).toMatchObject({ ok: false, scope: "agent" });
    expect(budgetVerdict(limits, { ...spend, agentDayUsd: 1.01 })).toMatchObject({ ok: false, scope: "agent" });
    expect(budgetVerdict({ ...limits, dailyUsd: null }, { ...spend, agentDayUsd: 5 }).ok).toBe(true);
  });
  it("computes percentages", () => {
    expect(pctUsed(5, 20)).toBe(25);
    expect(pctUsed(30, 20)).toBe(100);
    expect(pctUsed(1, 0)).toBe(100);
  });
});

describe("guard", () => {
  const base: GuardState = {
    systemPaused: false,
    agent: { enabled: true, paused: false, toolAllowlist: ["dummy.tick"] },
    run: { status: "running", cancelRequested: false, stepCount: 0, toolCalls: 0 },
    limits: { monthlyUsd: 6, dailyUsd: null, totalMonthlyUsd: 20, maxStepsPerRun: 3, maxToolCallsPerRun: 2, maxRunsPerDay: 5 },
    spend: { agentMonthUsd: 0, agentDayUsd: 0, totalMonthUsd: 0, agentRunsToday: 0 },
    tool: "dummy.tick",
    phase: "step",
  };
  const code = (s: Partial<GuardState>) => {
    const v = evaluateGuard({ ...base, ...s });
    return v.ok ? "ok" : v.code;
  };
  it("allows a normal step", () => expect(code({})).toBe("ok"));
  it("STOP ALL wins over everything", () =>
    expect(code({ systemPaused: true, agent: { ...base.agent!, paused: true }, spend: { ...base.spend, totalMonthUsd: 99 } })).toBe("system_paused"));
  it("respects agent state", () => {
    expect(code({ agent: { ...base.agent!, paused: true } })).toBe("agent_paused");
    expect(code({ agent: { ...base.agent!, enabled: false } })).toBe("agent_disabled");
    expect(code({ agent: null })).toBe("agent_missing");
  });
  it("respects run state and limits", () => {
    expect(code({ run: { ...base.run!, cancelRequested: true } })).toBe("run_cancelled");
    expect(code({ run: { ...base.run!, status: "stopped" } })).toBe("run_cancelled");
    expect(code({ run: { ...base.run!, stepCount: 3 } })).toBe("step_limit");
    expect(code({ run: { ...base.run!, toolCalls: 2 } })).toBe("tool_limit");
    expect(code({ tool: "email.send" })).toBe("tool_not_allowed");
    expect(code({ run: null })).toBe("run_missing");
  });
  it("checks budgets", () => {
    expect(code({ spend: { ...base.spend, agentMonthUsd: 6 } })).toBe("budget_agent");
    expect(code({ spend: { ...base.spend, totalMonthUsd: 20 } })).toBe("budget_total");
  });
  it("checks the daily run limit only when starting", () => {
    expect(code({ phase: "start", run: null, tool: undefined, spend: { ...base.spend, agentRunsToday: 5 } })).toBe("run_limit");
    expect(code({ spend: { ...base.spend, agentRunsToday: 5 } })).toBe("ok");
  });
});

describe("redaction", () => {
  it("redacts key=value secrets in free text", () => {
    expect(redact("login failed password=hunter2; api_key: abc123xyz, url ?token=t0k3n&x=1", {})).toBe(
      "login failed password=[REDACTED]; api_key: [REDACTED], url ?token=[REDACTED]&x=1",
    );
    expect(redact("the token count was 1200", {})).toBe("the token count was 1200");
  });
  const env = { ANTHROPIC_API_KEY: "custom-secret-value-123", DATABASE_URL: "postgres://u:pw@h/db" };
  it("removes known env values and token patterns", () => {
    const s = redact(
      "key custom-secret-value-123 and sk-ant-api03-abcdefghijklmnop and wsl_abcdefghijklmnop and ghp_abcdefghijklmnopqrstuvwx and Bearer abcdefghijklmnopqrst and postgres://user:hunter2@host/db",
      env,
    );
    expect(s).not.toMatch(/custom-secret|sk-ant-api03-abc|wsl_abc|ghp_abc|abcdefghijklmnopqrst|hunter2/);
    expect(s).toContain("[REDACTED");
  });
  it("redacts nested objects and secret-named keys", () => {
    const out = redactDeep({ a: { password: "plain", note: "uses sk-ant-xxxxxxxxxxxxxxxx" }, list: ["Bearer zzzzzzzzzzzzzzzz"] }, env);
    expect(out.a.password).toBe("[REDACTED]");
    expect(out.a.note).not.toContain("sk-ant-x");
    expect(out.list[0]).not.toContain("zzzz");
  });
  it("leaves ordinary text alone", () => {
    expect(redact("Morning brief: 3 new leads, 1 proposal due", env)).toBe("Morning brief: 3 new leads, 1 proposal due");
  });
});
