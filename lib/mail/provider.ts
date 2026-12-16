// Mailbox access. ImapFlow reads Zoho over IMAP; tests use an in-memory provider with the same interface.
import { ImapFlow } from "imapflow";

export type Folder = "INBOX" | "Sent";

export interface RawMail {
  uid: number;
  source: Buffer;
}

export interface FolderBatch {
  uidValidity: number;
  mails: RawMail[];
  highestUid: number;
}

export interface MailProvider {
  /** Messages with UID > sinceUid (or, on a first sync / changed UIDVALIDITY, from the last `firstSyncDays` days). */
  fetchNew(folder: Folder, since: { uidValidity: number | null; lastUid: number }, opts: { limit: number; firstSyncDays: number }): Promise<FolderBatch>;
  close(): Promise<void>;
}

export function imapConfigured() {
  return Boolean(process.env.IMAP_USER && process.env.IMAP_PASSWORD);
}

export async function connectImap(): Promise<MailProvider> {
  const client = new ImapFlow({
    host: process.env.IMAP_HOST || "imappro.zoho.com",
    port: Number(process.env.IMAP_PORT || 993),
    secure: true,
    auth: { user: process.env.IMAP_USER!, pass: process.env.IMAP_PASSWORD! },
    logger: false,
    socketTimeout: 60_000,
  });
  await client.connect();
  let sentPath: string | null = null;

  async function pathFor(folder: Folder) {
    if (folder === "INBOX") return "INBOX";
    if (!sentPath) {
      const list = await client.list();
      sentPath = list.find((m) => m.specialUse === "\\Sent")?.path ?? list.find((m) => /^sent( mail| items)?$/i.test(m.name))?.path ?? "Sent";
    }
    return sentPath;
  }

  return {
    async fetchNew(folder, since, opts) {
      const lock = await client.getMailboxLock(await pathFor(folder), { readOnly: true });
      try {
        const box = client.mailbox;
        if (!box) throw new Error(`Couldn't open ${folder}`);
        const uidValidity = Number(box.uidValidity);
        let uids: number[];
        if (since.uidValidity !== uidValidity || since.lastUid === 0) {
          const found = await client.search({ since: new Date(Date.now() - opts.firstSyncDays * 86400_000) }, { uid: true });
          uids = Array.isArray(found) ? found : [];
        } else {
          const found = await client.search({ uid: `${since.lastUid + 1}:*` }, { uid: true });
          uids = (Array.isArray(found) ? found : []).filter((u) => u > since.lastUid);
        }
        uids.sort((a, b) => a - b);
        const take = uids.slice(0, opts.limit);
        const mails: RawMail[] = [];
        if (take.length) {
          for await (const m of client.fetch(take.join(","), { uid: true, source: true }, { uid: true })) {
            if (m.source) mails.push({ uid: m.uid, source: m.source });
          }
        }
        const highestUid = take.length ? take[take.length - 1] : since.uidValidity === uidValidity ? since.lastUid : 0;
        return { uidValidity, mails, highestUid };
      } finally {
        lock.release();
      }
    },
    async close() {
      await client.logout().catch(() => client.close());
    },
  };
}
