// odysense.com hard rules (from the website's CLAUDE.md and HQ's knowledge base), checked on every proposed change.
export interface RuleFlag {
  rule: string;
  file: string;
  excerpt: string;
}

const RULES: { rule: string; re: RegExp }[] = [
  { rule: "Never mention CBQ / Commercial Bank of Qatar", re: /\bCBQ\b|Commercial Bank of Qatar/i },
  { rule: 'Never write "Office 317-04"', re: /Office\s*317-04/i },
  { rule: "No founding year or years in business", re: /\bsince (19|20)\d{2}\b|\b\d{1,2}\+?\s*years? (of experience|in business|in the market)\b|\bfounded in\b|\bestablished in (19|20)\d{2}/i },
  { rule: "Never name or describe the founder", re: /\b(co-?)?founder\b|\bمؤسس/i },
  { rule: "Never publish SEO pricing", re: /SEO[^.\n]{0,80}(QAR|SAR|AED|USD|\$|ريال)\s?\d|(QAR|SAR|USD|\$)\s?\d[\d,]*[^.\n]{0,40}\bSEO\b/i },
  { rule: "Never publish ad-spend figures", re: /ad[- ]?spend[^.\n]{0,40}(QAR|SAR|AED|USD|\$)\s?\d/i },
];

/** Scans added text (whole new files or the "+" lines of a patch). */
export function scanText(file: string, text: string): RuleFlag[] {
  const out: RuleFlag[] = [];
  for (const { rule, re } of RULES) {
    const m = re.exec(text);
    if (m) {
      const at = Math.max(0, m.index - 40);
      out.push({ rule, file, excerpt: text.slice(at, m.index + m[0].length + 40).replace(/\s+/g, " ").trim() });
    }
  }
  return out;
}

export function addedLines(patch: string | undefined) {
  return (patch ?? "")
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .map((l) => l.slice(1))
    .join("\n");
}

const AR = /(^|\/)ar\/|lib\/ar\//;
const CONTENT = /^(lib\/.*\.(ts|tsx)|app\/.*page\.tsx|components\/pages\/.*\.tsx|content\/)/;

/** English content changed with no Arabic file in the same change: the website requires an Arabic twin. */
export function arabicTwinFlag(files: string[]): RuleFlag | null {
  const english = files.filter((f) => CONTENT.test(f) && !AR.test(f) && !/\.test\./.test(f));
  const arabic = files.filter((f) => AR.test(f));
  if (english.length && !arabic.length && !files.every((f) => /components\/pages\//.test(f))) {
    return { rule: "Every English content change needs its Arabic twin (lib/ar/ or the page's COPY.ar)", file: english.join(", "), excerpt: "No Arabic file in this change" };
  }
  return null;
}
