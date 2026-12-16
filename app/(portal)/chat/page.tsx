import { asc } from "drizzle-orm";
import { ChatUI } from "@/components/hq/chat";
import { db } from "@/lib/db";
import { messages } from "@/lib/db/schema";

export const metadata = { title: "Chat" };

export default async function ChatPage() {
  const rows = await db().select().from(messages).orderBy(asc(messages.createdAt)).limit(200);
  return (
    <ChatUI
      initial={rows.map((m) => ({ id: m.id, role: m.role, body: m.body, channel: m.channel, attachments: m.attachments ?? [], createdAt: m.createdAt.toISOString() }))}
      uploadsEnabled={Boolean(process.env.BLOB_READ_WRITE_TOKEN)}
    />
  );
}
