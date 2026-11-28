"use client";

import { useMemo, useState } from "react";
import {
  ComposedChart,
  Line,
  Area,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { Card, CardTitle } from "@/components/ui/Card";
import { fmtCurrency } from "@/lib/utils";
import type { FinancialSnapshot } from "@/types";

type Range = "30d" | "90d" | "1y" | "all";

export function NetWorthChart({
  snapshots,
}: {
  snapshots: FinancialSnapshot[];
}) {
  const [range, setRange] = useState<Range>("90d");

  // Sort oldest → newest so the line reads left to right.
  const sorted = useMemo(
    () =>
      [...snapshots].sort((a, b) =>
        a.snapshot_date.localeCompare(b.snapshot_date)
      ),
    [snapshots]
  );

  const filtered = useMemo(() => {
    if (range === "all") return sorted;
    const days = range === "30d" ? 30 : range === "90d" ? 90 : 365;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    return sorted.filter((s) => s.snapshot_date >= cutoffStr);
  }, [sorted, range]);

  const data = useMemo(
    () =>
      filtered.map((s) => ({
        date: s.snapshot_date,
        label: formatShortDate(s.snapshot_date),
        assets: Number(s.total_assets),
        debt: -Number(s.total_debt), // negative so it drops below the x-axis
        netWorth: Number(s.net_worth),
        liquid: Number(s.liquid_cash),
      })),
    [filtered]
  );

  const latest = sorted[sorted.length - 1];
  const earliest = filtered[0];
  const change =
    latest && earliest
      ? Number(latest.net_worth) - Number(earliest.net_worth)
      : 0;
  const changePct =
    earliest && Math.abs(Number(earliest.net_worth)) > 0.01
      ? (change / Math.abs(Number(earliest.net_worth))) * 100
      : 0;

  if (sorted.length === 0) {
    return (
      <Card>
        <div className="flex items-center justify-between">
          <CardTitle>Net worth history</CardTitle>
        </div>
        <div className="text-sm text-[var(--muted-foreground)] mt-3">
          Daily snapshots will start appearing here after the cron runs
          tonight (12:00 UTC). One row per day.
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <CardTitle>Net worth history</CardTitle>
          {latest && (
            <div className="mt-1 text-xs text-[var(--muted-foreground)]">
              Today:{" "}
              <strong className="font-mono text-[var(--foreground)]">
                {fmtCurrency(Number(latest.net_worth))}
              </strong>
              {filtered.length > 1 && (
                <>
                  {" · "}
                  <span
                    className={
                      change >= 0
                        ? "text-[var(--teal)]"
                        : "text-[var(--coral)]"
                    }
                  >
                    {change >= 0 ? "+" : ""}
                    {fmtCurrency(change)}
                    {Math.abs(changePct) > 0.05 &&
                      ` (${changePct >= 0 ? "+" : ""}${changePct.toFixed(1)}%)`}
                  </span>{" "}
                  over {rangeLabel(range)}
                </>
              )}
            </div>
          )}
        </div>
        <div className="flex gap-1 text-xs">
          {(["30d", "90d", "1y", "all"] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={
                "px-2 py-1 rounded-md transition-colors " +
                (range === r
                  ? "bg-[var(--teal)] text-white"
                  : "bg-[var(--muted)] text-[var(--muted-foreground)] hover:bg-[var(--border)]")
              }
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data}>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="var(--border)"
            />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={24}
            />
            <YAxis
              tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
              tickFormatter={(v) => `$${Math.round(Number(v) / 1000)}k`}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              formatter={(value, name) => [
                fmtCurrency(Math.abs(Number(value))),
                name,
              ]}
              labelFormatter={(l) => l}
              contentStyle={{
                background: "var(--background)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                fontSize: 12,
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: 11 }}
              iconType="circle"
            />
            <Bar
              dataKey="assets"
              name="Assets"
              fill="var(--teal)"
              fillOpacity={0.3}
              stackId="stack"
            />
            <Bar
              dataKey="debt"
              name="Debt"
              fill="var(--coral)"
              fillOpacity={0.3}
              stackId="stack"
            />
            <Line
              type="monotone"
              dataKey="netWorth"
              name="Net worth"
              stroke="var(--foreground)"
              strokeWidth={2}
              dot={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-3 text-[11px] text-[var(--muted-foreground)]">
        {sorted.length} daily snapshot{sorted.length === 1 ? "" : "s"} ·
        first {formatShortDate(sorted[0].snapshot_date)} · last{" "}
        {formatShortDate(sorted[sorted.length - 1].snapshot_date)}
      </div>
    </Card>
  );
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function rangeLabel(r: Range): string {
  if (r === "30d") return "30 days";
  if (r === "90d") return "90 days";
  if (r === "1y") return "1 year";
  return "all time";
}
