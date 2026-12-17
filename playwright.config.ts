import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    // Use the sandbox's preinstalled Chromium when present.
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    // Test-only values: a scripted model (never active in production) and a fake WASL server run by the tests.
    env: {
      HQ_FAKE_MODEL: "1",
      WASL_SECRET: "wsl_e2e_test_key",
      WASL_API_BASE_URL: "http://127.0.0.1:3199",
      WASL_WEBHOOK_SECRET: "e2e-webhook-secret",
      WASL_WEBHOOK_TOKEN: "e2e-url-key-0123456789abcdef0123456789abcdef",
      OWNER_WHATSAPP_NUMBER: "+97400000001",
      OWNER_NAME: "Owner",
      CRON_SECRET: "e2e-cron-secret-0123456789",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "2526",
      SMTP_USER: "e2e",
      SMTP_PASSWORD: "e2e",
      MAIL_FROM_BD: "Sarah Test <sarah@example.com>",
      WEBSITE_LEADS_URL: "http://127.0.0.1:3198/api/leads/",
      WEBSITE_LEADS_PASSWORD: "e2e-leads-password",
      // No GitHub in tests: website merges must fail safely.
      GITHUB_TOKEN: "",
    },
  },
});
