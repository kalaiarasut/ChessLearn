"use client";

import React from "react";

interface PingIndicatorProps {
  pingMs: number | null;
  online?: boolean;
  label?: string;
  tooltipPlacement?: "top" | "bottom";
  testId?: string;
}

export function PingIndicator({
  pingMs,
  online = true,
  label,
  tooltipPlacement = "top",
  testId,
}: PingIndicatorProps) {
  let bars = 4;
  let barColor = "bg-emerald-500";
  let badgeBorder = "border-emerald-500/25 bg-emerald-500/10";
  let statusText = pingMs !== null ? `${pingMs} ms` : "Connected";
  let qualityText = "Measuring...";

  if (!online) {
    bars = 0;
    barColor = "bg-amber-500";
    badgeBorder = "border-amber-500/30 bg-amber-500/10";
    statusText = "Offline";
    qualityText = "Disconnected";
  } else if (pingMs !== null) {
    if (pingMs < 80) {
      bars = 4;
      barColor = "bg-emerald-500";
      badgeBorder = "border-emerald-500/25 bg-emerald-500/10";
      qualityText = "Excellent";
    } else if (pingMs < 160) {
      bars = 3;
      barColor = "bg-lime-500";
      badgeBorder = "border-lime-500/25 bg-lime-500/10";
      qualityText = "Good";
    } else if (pingMs < 300) {
      bars = 2;
      barColor = "bg-amber-500";
      badgeBorder = "border-amber-500/30 bg-amber-500/10";
      qualityText = "Fair";
    } else {
      bars = 1;
      barColor = "bg-rose-500";
      badgeBorder = "border-rose-500/30 bg-rose-500/10";
      qualityText = "Poor";
    }
  } else {
    qualityText = "Connected";
  }

  const barHeights = ["h-[4px]", "h-[7px]", "h-[10px]", "h-[13px]"];
  const tooltipPos =
    tooltipPlacement === "bottom"
      ? "top-full left-1/2 -translate-x-1/2 mt-2"
      : "bottom-full left-1/2 -translate-x-1/2 mb-2";

  return (
    <div
      data-testid={testId}
      tabIndex={0}
      aria-label={label ? `${label}: ${statusText}` : statusText}
      className={`group relative inline-flex items-center gap-1 px-1.5 py-1 rounded-md border transition-colors cursor-default outline-none ${badgeBorder}`}
    >
      <span className="flex items-end gap-[2px] h-[13px]" aria-hidden="true">
        {barHeights.map((hClass, idx) => {
          const active = idx < bars;
          return (
            <span
              key={idx}
              className={`w-[2.5px] rounded-full transition-colors ${hClass} ${
                active ? barColor : "bg-[var(--text-muted)]/30"
              }`}
            />
          );
        })}
      </span>

      {/* Hover / focus latency tooltip */}
      <div
        role="tooltip"
        className={`pointer-events-none absolute ${tooltipPos} z-[120] whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] shadow-xl opacity-0 scale-95 transition-all duration-150 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100`}
      >
        <div className="flex items-center gap-1.5">
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${
              online ? barColor : "bg-amber-500"
            }`}
          />
          <span className="font-mono font-bold">
            {online ? (pingMs !== null ? `${pingMs} ms` : "Checking ms...") : "Offline"}
          </span>
          <span className="text-[var(--text-muted)]">· {qualityText}</span>
        </div>
      </div>
    </div>
  );
}
