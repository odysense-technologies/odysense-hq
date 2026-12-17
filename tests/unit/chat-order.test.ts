// A message sent while the CEO is still replying must be the last thing the next turn sees.
import { beforeAll, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { threadMessages } from "@/lib/agents/loop";
import { finishTurn } from "@/lib/agents/turn";
import { testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

it("dates the CEO's reply by its turn, not by when it finished", async () => {
  await db.insert(schema.messages).values({ channel: "web", role: "owner", body: "hello", createdAt: new Date(Date.now() - 3000) });
  const [run] = await db.insert(schema.runs).values({ agentId: "ceo", trigger: "chat", status: "running", createdAt: new Date(Date.now() - 2000) }).returning();
  // The owner sends the next message while the first reply is still streaming…
  await db.insert(schema.messages).values({ channel: "web", role: "owner", body: "task: Draft the QFlow case study", createdAt: new Date(Date.now() - 1000) });
  // …and only then is the first reply saved.
  await finishTurn(db, { runId: run.id, input: { trigger: "chat", replyChannel: "web" }, text: "Noted: hello" });

  const msgs = await threadMessages(db);
  const last = msgs[msgs.length - 1];
  expect(last.role).toBe("user");
  expect(String(last.content)).toContain("task: Draft the QFlow case study");
  expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
});
