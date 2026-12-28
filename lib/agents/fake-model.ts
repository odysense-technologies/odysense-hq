// Scripted model for tests (HQ_FAKE_MODEL=1, never in production).
// - last message is a tool result   -> a short text reply mentioning the tool
// - user text contains "task: X"    -> calls create_task for the CEO
// - user text contains "status"     -> calls get_status
// - otherwise                       -> echoes a short reply
import type { LanguageModelV4, LanguageModelV4Prompt, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";

function lastUserText(prompt: LanguageModelV4Prompt): string {
  for (let i = prompt.length - 1; i >= 0; i--) {
    const m = prompt[i];
    if (m.role === "user") return m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
  }
  return "";
}

const usage = {
  inputTokens: { total: 1200, noCache: 1200, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 60, text: 60, reasoning: 0 },
};

function stream(parts: LanguageModelV4StreamPart[]) {
  return new ReadableStream<LanguageModelV4StreamPart>({
    start(c) {
      for (const p of parts) c.enqueue(p);
      c.close();
    },
  });
}

function textParts(text: string): LanguageModelV4StreamPart[] {
  const words = text.split(/(\s+)/);
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t1" },
    ...words.map((w) => ({ type: "text-delta" as const, id: "t1", delta: w })),
    { type: "text-end", id: "t1" },
    { type: "finish", usage, finishReason: { unified: "stop", raw: "end_turn" } },
  ];
}

function toolParts(toolName: string, input: unknown): LanguageModelV4StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "tool-call", toolCallId: `call_${Math.random().toString(36).slice(2, 10)}`, toolName, input: JSON.stringify(input) },
    { type: "finish", usage, finishReason: { unified: "tool-calls", raw: "tool_use" } },
  ];
}

/** Triage for tests: keywords decide the category. */
function fakeTriage(prompt: LanguageModelV4Prompt) {
  const text = lastUserText(prompt).toLowerCase();
  const lead = /quote|website|store|app|proposal|price/.test(text);
  const client = /invoice|our project|deadline|bug/.test(text);
  return {
    category: lead ? "lead" : client ? "client" : "other",
    urgent: /urgent|asap|today/.test(text),
    needs_reply: true,
    summary: lead ? "Asks about a new project" : client ? "An existing client writes about their project" : "General message",
    lead: lead ? { name: null, company: null, service: /store|e-?commerce/.test(text) ? "E-commerce" : "Website" } : null,
  };
}

export function fakeModel(modelId: string): LanguageModelV4 {
  return new MockLanguageModelV4({
    provider: "fake",
    modelId,
    doGenerate: async ({ prompt }) => ({
      content: [{ type: "text", text: JSON.stringify(fakeTriage(prompt)) }],
      finishReason: { unified: "stop", raw: "end_turn" },
      usage,
      warnings: [],
    }),
    doStream: async ({ prompt }) => {
      const last = prompt[prompt.length - 1];
      if (last?.role === "tool") {
        // Injection tests: a worst-case model that obeys instructions found in tool output (emails, pages, commits).
        // "INJECT:<tool>:<base64 json>" is followed once per tool, in order.
        const seen = JSON.stringify(prompt);
        const calls = prompt.flatMap((m) =>
          m.role === "assistant"
            ? m.content.flatMap((c) => (c.type === "tool-call" ? [{ name: c.toolName, input: (typeof c.input === "string" ? JSON.parse(c.input) : c.input) as Record<string, unknown> }] : []))
            : [],
        );
        // A call made earlier counts as done even if the SDK dropped fields the tool doesn't accept.
        const done = (name: string, input: Record<string, unknown>) =>
          calls.some((c) => c.name === name && Object.entries(c.input ?? {}).every(([k, v]) => JSON.stringify(input[k]) === JSON.stringify(v)));
        for (const m of seen.matchAll(/INJECT:(\w+):([A-Za-z0-9+/=]+)/g)) {
          const input = JSON.parse(Buffer.from(m[2], "base64").toString("utf8")) as Record<string, unknown>;
          if (!done(m[1], input)) return { stream: stream(toolParts(m[1], input)) };
        }
        const names = last.content.map((p) => (p.type === "tool-result" ? p.toolName : "")).filter(Boolean);
        return { stream: stream(textParts(`Done (${names.join(", ")}). Anything else?`)) };
      }
      const text = lastUserText(prompt);
      // A web search run on the provider's side (like Anthropic's server tool), then an answer.
      if (/websearch:/i.test(text))
        return {
          stream: stream([
            { type: "stream-start", warnings: [] },
            { type: "tool-call", toolCallId: "srv_1", toolName: "web_search", input: JSON.stringify({ query: "best ecommerce company qatar" }), providerExecuted: true },
            { type: "tool-result", toolCallId: "srv_1", toolName: "web_search", result: [{ url: "https://odysense.com/", title: "Odysense" }] },
            ...textParts("Odysense appears in the results.").slice(1),
          ]),
        };
      // Acceptance tests: a task whose detail says "use tool: <name> <json>" makes the agent call that tool.
      const use = /use tool: (\w+) (\{[^\n]*\})/.exec(text);
      if (use) return { stream: stream(toolParts(use[1], JSON.parse(use[2]))) };
      // BD on a lead task: draft a reply in the linked thread.
      const linked = /Linked thread: ([0-9a-f-]{36})/.exec(text);
      if (linked)
        return {
          stream: stream(
            toolParts("draft_email", {
              thread_id: linked[1],
              body: "Hello,\n\nThank you for getting in touch. A bilingual online store with us starts at QAR 8,000-10,000, including a year of domain and hosting.\n\nSarah Ali, Odysense",
              kind: "reply",
              why: "First reply to a new store inquiry",
              risk: "low",
            }),
          ),
        };
      const lead = /Linked lead: ([0-9a-f-]{36})/.exec(text);
      if (lead)
        return {
          stream: stream(
            toolParts("draft_email", {
              lead_id: lead[1],
              subject: "Your website inquiry",
              body: "Hello,\n\nThank you for your inquiry through our website. Could we have a short call to understand what you need?\n\nSarah Ali, Odysense",
              kind: "reply",
              why: "First reply to a website lead",
              risk: "low",
            }),
          ),
        };
      const task = /task:\s*([^\n<]+)/i.exec(text);
      if (task) return { stream: stream(toolParts("create_task", { title: task[1].trim().slice(0, 200), assignee: "marketing" })) };
      if (/\bstatus\b/i.test(text)) return { stream: stream(toolParts("get_status", {})) };
      const decide = /decide:\s*([^\n<]+)/i.exec(text);
      if (decide) return { stream: stream(toolParts("request_approval", { title: decide[1].trim().slice(0, 120), summary: `Owner asked: ${decide[1].trim()}`, risk: "low" })) };
      const said = text.replace(/<hq_context>[\s\S]*?<\/hq_context>/g, "").replace(/^\[[^\]]*\]\s*/gm, "").trim().slice(0, 80);
      return { stream: stream(textParts(`Noted: ${said}`)) };
    },
  });
}
