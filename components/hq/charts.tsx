// Small server-rendered SVG charts in the portal's palette. Each has a text label for screen readers and a native tooltip per point.

/** A trend line for one KPI; nulls are gaps. */
export function Sparkline({
  points,
  label,
  width = 160,
  height = 36,
}: {
  points: { day: string; value: number | null }[];
  label: string;
  width?: number;
  height?: number;
}) {
  const vals = points
    .map((p) => p.value)
    .filter((v): v is number => v !== null);
  if (vals.length < 2)
    return (
      <div
        className="flex h-9 items-center text-[11px] text-muted-foreground"
        aria-label={`${label}: not enough history yet`}
      >
        Trend after a few days
      </div>
    );
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const pad = 3;
  const x = (i: number) =>
    pad + (i * (width - 2 * pad)) / Math.max(points.length - 1, 1);
  const y = (v: number) =>
    max === min
      ? height / 2
      : height - pad - ((v - min) * (height - 2 * pad)) / (max - min);
  const segs: string[] = [];
  let pen = false;
  points.forEach((p, i) => {
    if (p.value === null) return void (pen = false);
    segs.push(`${pen ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`);
    pen = true;
  });
  const lastIdx = points.map((p) => p.value !== null).lastIndexOf(true);
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label}: ${vals[0]} to ${vals[vals.length - 1]} over ${points.length} days`}
      className="overflow-visible"
    >
      <path
        d={segs.join(" ")}
        fill="none"
        stroke="var(--chart-1)"
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {points.map((p, i) =>
        p.value === null ? null : (
          <circle
            key={p.day}
            cx={x(i)}
            cy={y(p.value)}
            r={i === lastIdx ? 2.75 : 6}
            fill={i === lastIdx ? "var(--chart-1)" : "transparent"}
          >
            <title>{`${p.day}: ${p.value}`}</title>
          </circle>
        ),
      )}
    </svg>
  );
}

const AGENT_COLORS: Record<string, string> = {
  ceo: "var(--chart-1)",
  bd: "var(--chart-2)",
  marketing: "var(--chart-3)",
  sales: "var(--chart-4)",
  website: "var(--chart-5)",
  delivery: "var(--warning)",
};
export const agentColor = (id: string) =>
  AGENT_COLORS[id] ?? "var(--muted-foreground)";

/** Daily spend stacked by agent. Bars are drawn in SVG; every label is HTML so it stays readable at any width. */
export function StackedBars({
  days,
  series,
  label,
  height = 140,
}: {
  days: string[];
  series: { id: string; name: string; values: number[] }[];
  label: string;
  height?: number;
}) {
  const totals = days.map((_, i) =>
    series.reduce((s, x) => s + (x.values[i] ?? 0), 0),
  );
  const max = Math.max(...totals, 0.01);
  const W = days.length * 10;
  const fmt = (v: number) => `USD ${v.toFixed(v < 0.1 && v > 0 ? 3 : 2)}`;
  const ticks = days
    .map((d, i) => ({ d, i }))
    .filter(({ i }) => (days.length - 1 - i) % 7 === 0);
  return (
    <figure className="space-y-1.5">
      <p className="text-[11px] text-muted-foreground tabular-nums">
        Highest day {fmt(max)}
      </p>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        className="block w-full"
        style={{ height }}
        role="img"
        aria-label={`${label}. Highest day ${fmt(max)}.`}
      >
        <line
          x1={0}
          x2={W}
          y1={height - 0.5}
          y2={height - 0.5}
          stroke="var(--border)"
          vectorEffect="non-scaling-stroke"
        />
        {days.map((d, i) => {
          let yTop = height;
          return (
            <g key={d}>
              {series.map((s) => {
                const v = s.values[i] ?? 0;
                if (!v) return null;
                const h = Math.max((v / max) * (height - 4), 1);
                yTop -= h;
                return (
                  <rect
                    key={s.id}
                    x={i * 10 + 1.5}
                    y={yTop}
                    width={7}
                    height={h}
                    fill={agentColor(s.id)}
                  >
                    <title>{`${d} · ${s.name}: ${fmt(v)}`}</title>
                  </rect>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div
        className="relative h-4 text-[11px] text-muted-foreground tabular-nums"
        aria-hidden
      >
        {ticks.map(({ d, i }) => (
          <span
            key={d}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: `${((i + 0.5) / days.length) * 100}%` }}
          >
            {d.slice(5)}
          </span>
        ))}
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5">
            <span
              className="inline-block size-2.5 rounded-sm"
              style={{ background: agentColor(s.id) }}
            />
            {s.name}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
