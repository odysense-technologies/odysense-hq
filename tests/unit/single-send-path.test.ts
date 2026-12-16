import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SKIP = new Set(["node_modules", ".next", ".git", "test-results", "playwright-report", ".workflow-data", "tests"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name) || name.startsWith(".well-known")) return [];
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx|js|mjs|cjs)$/.test(name) ? [p] : [];
  });
}

describe("single send path", () => {
  it("only lib/email/send.ts imports nodemailer or opens an SMTP connection", () => {
    const offenders = files(process.cwd())
      .filter((f) => !f.endsWith(path.join("lib", "email", "send.ts")) && !f.endsWith("eslint.config.mjs"))
      .filter((f) => /from\s+["']nodemailer|require\(\s*["']nodemailer|smtp-server|createTransport\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
