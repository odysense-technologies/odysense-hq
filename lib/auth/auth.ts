import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { magicLink } from "better-auth/plugins";
import { db } from "../db";
import { account, rateLimit, session, user, verification } from "../db/schema";
import { env, isProd } from "../env";
import { sendSignInLink } from "./mailer";

export const COOKIE_PREFIX = "hq";
export const SESSION_HOURS = 12;

function create() {
  const e = env();
  return betterAuth({
    appName: "Odysense HQ",
    secret: e.BETTER_AUTH_SECRET,
    baseURL: e.BETTER_AUTH_URL,
    database: drizzleAdapter(db(), {
      provider: "pg",
      schema: { user, session, account, verification, rateLimit },
    }),
    session: {
      expiresIn: SESSION_HOURS * 60 * 60,
      // Fixed 12-hour sessions: no sliding renewal.
      disableSessionRefresh: true,
    },
    rateLimit: { enabled: true, storage: "database", window: 60, max: 30 },
    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      useSecureCookies: isProd() || e.BETTER_AUTH_URL?.startsWith("https://"),
    },
    databaseHooks: {
      user: {
        create: {
          // Only the owner can ever have an account.
          before: async (u) => {
            if (u.email.toLowerCase() !== e.OWNER_EMAIL) {
              throw new APIError("FORBIDDEN", { message: "Not allowed" });
            }
            return { data: u };
          },
        },
      },
    },
    plugins: [
      magicLink({
        expiresIn: 10 * 60,
        storeToken: "hashed",
        rateLimit: { window: 300, max: 5 },
        sendMagicLink: async ({ email, url }) => {
          // Same response for any address; only the owner gets an email.
          if (email.toLowerCase() !== e.OWNER_EMAIL) return;
          await sendSignInLink(email, url);
        },
      }),
      nextCookies(),
    ],
  });
}

let instance: ReturnType<typeof create> | null = null;

export function auth() {
  instance ??= create();
  return instance;
}

export function resetAuth() {
  instance = null;
}
