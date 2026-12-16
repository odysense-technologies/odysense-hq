import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // The single send path: only lib/email/send.ts may talk to SMTP.
  {
    ignores: ["lib/email/send.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "nodemailer", message: "Email is sent only by lib/email/send.ts (sendEmail), after the owner's approval." }], patterns: ["nodemailer/*"] }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "app/.well-known/workflow/**",
    "test-results/**",
    "playwright-report/**",
  ]),
]);

export default eslintConfig;
