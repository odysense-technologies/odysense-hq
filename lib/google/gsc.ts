import { googleJson } from "./auth";

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
// "sc-domain:https://…" is a mix of a domain property and a URL property; treat it as the URL property.
export const siteUrl = () => (process.env.GSC_SITE_URL || "https://odysense.com/").replace(/^sc-domain:(https?:\/\/)/, "$1");

export interface GscRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export type GscDimension = "query" | "page" | "country" | "device" | "date";

/** Search performance for odysense.com. Dates are YYYY-MM-DD; Search Console data lags about 2-3 days. */
export async function gscPerformance(x: {
  startDate: string;
  endDate: string;
  dimensions: GscDimension[];
  rowLimit?: number;
  queryContains?: string;
  pageContains?: string;
  country?: string; // ISO-3166 alpha-3, e.g. qat, sau
}) {
  const filters = [
    x.queryContains ? { dimension: "query", operator: "contains", expression: x.queryContains } : null,
    x.pageContains ? { dimension: "page", operator: "contains", expression: x.pageContains } : null,
    x.country ? { dimension: "country", operator: "equals", expression: x.country } : null,
  ].filter(Boolean);
  const r = await googleJson<{ rows?: GscRow[] }>(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl())}/searchAnalytics/query`, SCOPE, {
    startDate: x.startDate,
    endDate: x.endDate,
    dimensions: x.dimensions,
    rowLimit: Math.min(x.rowLimit ?? 25, 250),
    dimensionFilterGroups: filters.length ? [{ filters }] : undefined,
  });
  return (r.rows ?? []).map((row) => ({
    keys: row.keys,
    clicks: row.clicks,
    impressions: row.impressions,
    ctr: Math.round(row.ctr * 10000) / 100,
    position: Math.round(row.position * 10) / 10,
  }));
}

export async function gscInspect(url: string) {
  const r = await googleJson<{ inspectionResult?: { indexStatusResult?: Record<string, unknown> } }>("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", SCOPE, {
    inspectionUrl: url,
    siteUrl: siteUrl(),
  });
  const s = r.inspectionResult?.indexStatusResult ?? {};
  return { verdict: s.verdict, coverageState: s.coverageState, lastCrawlTime: s.lastCrawlTime, googleCanonical: s.googleCanonical, robotsTxtState: s.robotsTxtState };
}
