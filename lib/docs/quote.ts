// Quotations: lines checked against the published prices, then a DOCX and a PDF stored privately.
// Company details are the public ones from odysense.com. No terms are invented: only price, validity and a scope note.
import { and, eq, gte, sql } from "drizzle-orm";
import { AlignmentType, Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from "docx";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { Db } from "../db";
import { documents, kbPrices, type EmailAttachment, type QuoteLine } from "../db/schema";
import { checkPrice } from "../kb";
import { storeFile } from "../files";

export const COMPANY = {
  name: "Odysense",
  address: ["Innovation Centre, Qatar Science & Technology Park", "Doha, Qatar"],
  contact: "contact@odysense.com · +974 3066 6516 · odysense.com",
};

export interface QuoteInput {
  clientName: string;
  clientCompany?: string | null;
  title: string;
  lines: { service: string; description: string; qty: number; unitQar: number }[];
  notes?: string | null;
  validDays?: number;
  threadId?: string | null;
}

const qar = (n: number) => `QAR ${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
// pdf-lib's standard fonts only cover WinAnsi; replace what they can't draw.
const ansi = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/·/g, "-").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

export async function nextQuoteNumber(db: Db, now = new Date()) {
  const year = now.getUTCFullYear();
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(documents)
    .where(and(eq(documents.kind, "quote"), gte(documents.createdAt, new Date(Date.UTC(year, 0, 1)))));
  return `Q-${year}-${String(n + 1).padStart(4, "0")}`;
}

export async function checkLines(db: Db, lines: QuoteInput["lines"]): Promise<QuoteLine[]> {
  const prices = await db.select().from(kbPrices);
  return lines.map((l) => {
    const c = checkPrice(prices.find((p) => p.key === l.service), l.unitQar);
    return { ...l, flag: c.ok ? null : c.flag };
  });
}

function docxFile(number: string, date: string, validUntil: string, q: QuoteInput, lines: QuoteLine[], total: number) {
  const cell = (text: string, bold = false, right = false) =>
    new TableCell({ children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text, bold })] })] });
  const doc = new Document({
    creator: COMPANY.name,
    title: `Quotation ${number}`,
    sections: [
      {
        children: [
          new Paragraph({ children: [new TextRun({ text: COMPANY.name, bold: true, size: 36 })] }),
          ...COMPANY.address.map((a) => new Paragraph({ children: [new TextRun({ text: a, size: 18 })] })),
          new Paragraph({ children: [new TextRun({ text: COMPANY.contact, size: 18 })] }),
          new Paragraph({ text: "" }),
          new Paragraph({ children: [new TextRun({ text: `Quotation ${number}`, bold: true, size: 28 })] }),
          new Paragraph({ text: `Date: ${date} · Valid until: ${validUntil}` }),
          new Paragraph({ text: `For: ${q.clientName}${q.clientCompany ? `, ${q.clientCompany}` : ""}` }),
          new Paragraph({ children: [new TextRun({ text: q.title, bold: true })] }),
          new Paragraph({ text: "" }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({ children: [cell("Item", true), cell("Qty", true, true), cell("Unit price", true, true), cell("Amount", true, true)] }),
              ...lines.map((l) => new TableRow({ children: [cell(l.description), cell(String(l.qty), false, true), cell(qar(l.unitQar), false, true), cell(qar(l.qty * l.unitQar), false, true)] })),
              new TableRow({ children: [cell("Total", true), cell(""), cell(""), cell(qar(total), true, true)] }),
            ],
          }),
          new Paragraph({ text: "" }),
          new Paragraph({ text: "All prices in Qatari riyals (QAR). Final scope and timeline are confirmed in the project proposal." }),
          ...(q.notes ? [new Paragraph({ text: q.notes })] : []),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

async function pdfFile(number: string, date: string, validUntil: string, q: QuoteInput, lines: QuoteLine[], total: number) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Quotation ${number}`);
  pdf.setAuthor(COMPANY.name);
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.086, 0.082, 0.102);
  const slate = rgb(0.36, 0.35, 0.39);
  let y = 790;
  const text = (s: string, x: number, size = 10, f = font, color = ink) => page.drawText(ansi(s), { x, y, size, font: f, color });
  text(COMPANY.name, 50, 22, bold);
  y -= 18;
  for (const a of [...COMPANY.address, COMPANY.contact]) {
    text(a, 50, 9, font, slate);
    y -= 12;
  }
  y -= 18;
  text(`Quotation ${number}`, 50, 16, bold);
  y -= 18;
  text(`Date: ${date}   Valid until: ${validUntil}`, 50, 10, font, slate);
  y -= 14;
  text(`For: ${q.clientName}${q.clientCompany ? `, ${q.clientCompany}` : ""}`, 50);
  y -= 16;
  text(q.title.slice(0, 90), 50, 11, bold);
  y -= 26;
  const cols = [50, 330, 380, 470];
  ["Item", "Qty", "Unit price", "Amount"].forEach((h, i) => text(h, cols[i], 10, bold));
  y -= 6;
  page.drawLine({ start: { x: 50, y }, end: { x: 545, y }, thickness: 0.5, color: slate });
  y -= 14;
  for (const l of lines) {
    const desc = ansi(l.description);
    const chunks = desc.match(/.{1,48}(\s|$)/g) ?? [desc];
    text(chunks[0].trim(), cols[0]);
    text(String(l.qty), cols[1]);
    text(qar(l.unitQar), cols[2]);
    text(qar(l.qty * l.unitQar), cols[3]);
    for (const c of chunks.slice(1)) {
      y -= 12;
      text(c.trim(), cols[0]);
    }
    y -= 16;
  }
  page.drawLine({ start: { x: 50, y: y + 6 }, end: { x: 545, y: y + 6 }, thickness: 0.5, color: slate });
  y -= 8;
  text("Total", cols[0], 11, bold);
  text(qar(total), cols[3], 11, bold);
  y -= 30;
  text("All prices in Qatari riyals (QAR). Final scope and timeline are confirmed in the project proposal.", 50, 9, font, slate);
  if (q.notes) {
    for (const c of ansi(q.notes).match(/.{1,95}(\s|$)/g) ?? []) {
      y -= 13;
      text(c.trim(), 50, 9, font, slate);
    }
  }
  return Buffer.from(await pdf.save());
}

export async function createQuote(db: Db, q: QuoteInput, meta: { agentId?: string; runId?: string | null }) {
  if (!q.lines.length) throw new Error("A quote needs at least one line");
  const lines = await checkLines(db, q.lines);
  const total = lines.reduce((s, l) => s + l.qty * l.unitQar, 0);
  const now = new Date();
  const number = await nextQuoteNumber(db, now);
  const date = now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Qatar" });
  const validUntil = new Date(now.getTime() + (q.validDays ?? 30) * 86400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Qatar" });
  const [docx, pdf] = await Promise.all([docxFile(number, date, validUntil, q, lines, total), pdfFile(number, date, validUntil, q, lines, total)]);
  const files: EmailAttachment[] = [
    await storeFile("docs", `Odysense-${number}.pdf`, pdf, "application/pdf"),
    await storeFile("docs", `Odysense-${number}.docx`, Buffer.from(docx), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
  ];
  const flags = lines.filter((l) => l.flag).map((l) => l.flag!);
  const [row] = await db
    .insert(documents)
    .values({ kind: "quote", number, title: q.title, threadId: q.threadId ?? null, data: { ...q, lines, total }, files, flags, agentId: meta.agentId ?? null, runId: meta.runId ?? null })
    .returning();
  return { document: row, total, flags, lines };
}
