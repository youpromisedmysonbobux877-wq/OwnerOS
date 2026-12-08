"use client";
import * as React from "react";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, BarChart, Bar, LineChart, Line, ReferenceLine,
} from "recharts";
import { cn, formatMoney, formatNumber } from "@/lib/utils";

export const SERIES = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)", "var(--chart-7)", "var(--chart-8)"];

export interface SeriesDef {
  key: string;
  label: string;
  color?: string;
  dashed?: boolean;
}

type Fmt = "money" | "number" | "hours" | "percent";
const fmtValue = (v: number, f: Fmt, currency?: string, compact = false) =>
  f === "money" ? formatMoney(v, currency, compact) : f === "hours" ? `${formatNumber(v, 1)}h` : f === "percent" ? `${formatNumber(v, 1)}%` : formatNumber(v, compact ? 1 : 0);

function ChartTooltip({ active, payload, label, series, format, currency }: {
  active?: boolean; payload?: { dataKey: string; value: number }[]; label?: string; series: SeriesDef[]; format: Fmt; currency?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-40 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="mb-1.5 font-medium">{label}</div>
      {series.map((s, i) => {
        const p = payload.find((x) => x.dataKey === s.key);
        if (!p || p.value == null) return null;
        return (
          <div key={s.key} className="flex items-center justify-between gap-4 py-0.5">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className="h-2 w-2 rounded-[3px]" style={{ background: s.color ?? SERIES[i] }} />
              {s.label}
            </span>
            <span className="font-medium tabular">{fmtValue(p.value, format, currency)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Legend({ series, className }: { series: SeriesDef[]; className?: string }) {
  if (series.length < 2) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      {series.map((s, i) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className={cn("h-2 w-3 rounded-[3px]", s.dashed && "h-0 border-t-2 border-dashed bg-transparent")} style={s.dashed ? { borderColor: s.color ?? SERIES[i] } : { background: s.color ?? SERIES[i] }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

const axisProps = {
  tickLine: false,
  axisLine: false,
  tick: { fontSize: 11 },
} as const;

export function TrendChart({
  data, series, xKey = "label", height = 240, format = "money", currency, area = true, className, zeroLine,
}: {
  data: object[]; series: SeriesDef[]; xKey?: string; height?: number; format?: Fmt; currency?: string; area?: boolean; className?: string; zeroLine?: boolean;
}) {
  const id = React.useId().replace(/:/g, "");
  const Chart = area ? AreaChart : LineChart;
  return (
    <div className={className}>
      <Legend series={series} className="mb-3" />
      <div style={{ height }} role="img" aria-label={`Chart of ${series.map((s) => s.label).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={data} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
            <defs>
              {series.map((s, i) => (
                <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color ?? SERIES[i]} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={s.color ?? SERIES[i]} stopOpacity={0} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="0" />
            <XAxis dataKey={xKey} {...axisProps} minTickGap={16} tickMargin={8} />
            <YAxis {...axisProps} width={56} tickFormatter={(v) => fmtValue(v, format, currency, true)} />
            {zeroLine && <ReferenceLine y={0} stroke="var(--axis)" />}
            <Tooltip cursor={{ stroke: "var(--axis)", strokeWidth: 1 }} content={<ChartTooltip series={series} format={format} currency={currency} />} />
            {series.map((s, i) =>
              area ? (
                <Area key={s.key} type="monotone" dataKey={s.key} stroke={s.color ?? SERIES[i]} strokeWidth={2} strokeDasharray={s.dashed ? "4 4" : undefined} fill={s.dashed ? "transparent" : `url(#${id}-${s.key})`} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} />
              ) : (
                <Line key={s.key} type="monotone" dataKey={s.key} stroke={s.color ?? SERIES[i]} strokeWidth={2} strokeDasharray={s.dashed ? "4 4" : undefined} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} />
              ),
            )}
          </Chart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function BarsChart({
  data, series, xKey = "label", height = 240, format = "money", currency, stacked, className, layout = "horizontal",
}: {
  data: object[]; series: SeriesDef[]; xKey?: string; height?: number; format?: Fmt; currency?: string; stacked?: boolean; className?: string; layout?: "horizontal" | "vertical";
}) {
  return (
    <div className={className}>
      <Legend series={series} className="mb-3" />
      <div style={{ height }} role="img" aria-label={`Bar chart of ${series.map((s) => s.label).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barGap={2} barCategoryGap="24%" layout={layout}>
            <CartesianGrid vertical={layout === "vertical"} horizontal={layout === "horizontal"} />
            {layout === "horizontal" ? (
              <>
                <XAxis dataKey={xKey} {...axisProps} tickMargin={8} minTickGap={8} />
                <YAxis {...axisProps} width={56} tickFormatter={(v) => fmtValue(v, format, currency, true)} />
              </>
            ) : (
              <>
                <XAxis type="number" {...axisProps} tickFormatter={(v) => fmtValue(v, format, currency, true)} />
                <YAxis type="category" dataKey={xKey} {...axisProps} width={110} />
              </>
            )}
            <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.6 }} content={<ChartTooltip series={series} format={format} currency={currency} />} />
            {series.map((s, i) => (
              <Bar key={s.key} dataKey={s.key} fill={s.color ?? SERIES[i]} stackId={stacked ? "a" : undefined} radius={stacked ? (i === series.length - 1 ? [4, 4, 0, 0] : 0) : layout === "vertical" ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={28} stroke="var(--card)" strokeWidth={stacked ? 1 : 0} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Ranked horizontal bars rendered in HTML — readable labels, values in text ink. */
export function BarList({
  items, format = "money", currency, color = "var(--chart-1)", max, onSelect, limit = 8,
}: {
  items: { id?: string; name: string; value: number; sub?: string }[]; format?: Fmt; currency?: string; color?: string; max?: number; onSelect?: (id: string) => void; limit?: number;
}) {
  const shown = items.slice(0, limit);
  const rest = items.slice(limit).reduce((s, i) => s + i.value, 0);
  const all = rest > 0 ? [...shown, { name: `Other (${items.length - limit})`, value: rest }] : shown;
  const m = max ?? Math.max(1, ...all.map((i) => i.value));
  const total = items.reduce((s, i) => s + i.value, 0);
  return (
    <div className="space-y-2.5">
      {all.map((it, i) => (
        <button
          key={(it as { id?: string }).id ?? it.name + i}
          disabled={!onSelect || !(it as { id?: string }).id}
          onClick={() => onSelect && (it as { id?: string }).id && onSelect((it as { id?: string }).id!)}
          className="group block w-full text-left disabled:cursor-default"
        >
          <div className="mb-1 flex items-baseline justify-between gap-3 text-[12.5px]">
            <span className="truncate font-medium group-enabled:group-hover:underline">{it.name}</span>
            <span className="shrink-0 tabular text-muted-foreground">
              <span className="text-foreground">{fmtValue(it.value, format, currency)}</span>
              {total > 0 && <span className="ml-1.5">{Math.round((it.value / total) * 100)}%</span>}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-muted">
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(it.value / m) * 100}%`, background: color, opacity: it.name.startsWith("Other (") ? 0.45 : 1 }} />
          </div>
        </button>
      ))}
    </div>
  );
}

export function Sparkline({ values, color = "var(--chart-1)", height = 32 }: { values: number[]; color?: string; height?: number }) {
  const data = values.map((v, i) => ({ i, v }));
  return (
    <div style={{ height }} aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 2, bottom: 2, left: 0, right: 0 }}>
          <Line type="monotone" dataKey="v" stroke={color} strokeWidth={1.75} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
