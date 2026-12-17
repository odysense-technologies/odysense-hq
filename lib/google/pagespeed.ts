// PageSpeed Insights (lab + field data). PAGESPEED_API_KEY raises the quota; without it, Google allows a few calls.
export async function pageSpeed(url: string, strategy: "mobile" | "desktop" = "mobile", fetchImpl: typeof fetch = fetch) {
  const qs = new URLSearchParams({ url, strategy, category: "performance" });
  for (const c of ["seo", "accessibility", "best-practices"]) qs.append("category", c);
  if (process.env.PAGESPEED_API_KEY) qs.set("key", process.env.PAGESPEED_API_KEY);
  const res = await fetchImpl(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${qs}`, { signal: AbortSignal.timeout(90_000) });
  const j = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    lighthouseResult?: { categories?: Record<string, { score: number | null }>; audits?: Record<string, { numericValue?: number; displayValue?: string }> };
    loadingExperience?: { overall_category?: string; metrics?: Record<string, { percentile: number; category: string }> };
  };
  if (!res.ok) throw new Error(`PageSpeed ${res.status}: ${j.error?.message ?? "error"}`.slice(0, 300));
  const cat = j.lighthouseResult?.categories ?? {};
  const a = j.lighthouseResult?.audits ?? {};
  const score = (k: string) => (cat[k]?.score == null ? null : Math.round((cat[k]!.score as number) * 100));
  const field = j.loadingExperience?.metrics ?? {};
  return {
    url,
    strategy,
    scores: { performance: score("performance"), seo: score("seo"), accessibility: score("accessibility"), bestPractices: score("best-practices") },
    lab: { lcp: a["largest-contentful-paint"]?.displayValue, cls: a["cumulative-layout-shift"]?.displayValue, tbt: a["total-blocking-time"]?.displayValue, fcp: a["first-contentful-paint"]?.displayValue },
    field: j.loadingExperience?.overall_category
      ? {
          overall: j.loadingExperience.overall_category,
          lcpMs: field.LARGEST_CONTENTFUL_PAINT_MS?.percentile,
          inpMs: field.INTERACTION_TO_NEXT_PAINT?.percentile,
          cls: field.CUMULATIVE_LAYOUT_SHIFT_SCORE ? field.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : undefined,
        }
      : null,
  };
}
