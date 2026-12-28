// Unhandled errors in routes and pages are logged as error events, which also alert the owner (lib/runtime/alerts.ts).
export async function onRequestError(error: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { db } = await import("@/lib/db");
    const { logEvent } = await import("@/lib/runtime/events");
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    await logEvent(db(), { level: "error", type: "app.request_error", message: `${request.method} ${request.path.split("?")[0]}: ${message}`.slice(0, 1000) });
  } catch {
    // Logging must never make a failing request worse.
  }
}
