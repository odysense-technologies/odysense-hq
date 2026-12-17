import { googleJson } from "./auth";

const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

export async function ga4Report(x: { startDate: string; endDate: string; dimensions: string[]; metrics: string[]; limit?: number }) {
  const property = process.env.GA4_PROPERTY_ID;
  if (!property) throw new Error("GA4_PROPERTY_ID isn't set");
  const r = await googleJson<{ dimensionHeaders?: { name: string }[]; metricHeaders?: { name: string }[]; rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[] }>(
    `https://analyticsdata.googleapis.com/v1beta/properties/${property}:runReport`,
    SCOPE,
    {
      dateRanges: [{ startDate: x.startDate, endDate: x.endDate }],
      dimensions: x.dimensions.map((name) => ({ name })),
      metrics: x.metrics.map((name) => ({ name })),
      limit: Math.min(x.limit ?? 25, 250),
      orderBys: x.metrics.length ? [{ metric: { metricName: x.metrics[0] }, desc: true }] : undefined,
    },
  );
  const dims = (r.dimensionHeaders ?? []).map((h) => h.name);
  const mets = (r.metricHeaders ?? []).map((h) => h.name);
  return (r.rows ?? []).map((row) => ({
    ...Object.fromEntries(dims.map((d, i) => [d, row.dimensionValues[i]?.value])),
    ...Object.fromEntries(mets.map((m, i) => [m, Number(row.metricValues[i]?.value)])),
  }));
}
