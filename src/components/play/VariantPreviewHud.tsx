"use client";

import React from "react";
import themeManifest from "@/data/themeManifest.json";
import type { DropPieceSymbol, OnlineVariantId, VariantGameSnapshot } from "@/lib/chess/variants";

const BOARD_THEME_ASSETS = themeManifest.boardAssets as Record<string, string>;
const PIECE_THEME_ASSETS = themeManifest.pieceAssets as Record<string, string>;
const POCKET_SYMBOLS: DropPieceSymbol[] = ["p", "n", "b", "r", "q"];

function PreviewPieceImg({ code, pieceTheme }: { code: string; pieceTheme: string }) {
  const isUpper = code === code.toUpperCase();
  const fileName = `${isUpper ? "w" : "b"}${code.toUpperCase()}`;
  return (
    <img
      src={`${PIECE_THEME_ASSETS[pieceTheme] ?? `/pieces/${pieceTheme}/150`}/${fileName}.png`}
      alt={code}
      draggable={false}
      className="w-full h-full object-contain select-none pointer-events-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)]"
    />
  );
}

interface VariantPreviewTopBarProps {
  variant: OnlineVariantId;
  snapshot: VariantGameSnapshot;
  label: string;
  moveSan: string | null;
  moveNumber: number;
  moverColor: "w" | "b" | null;
  pieceTheme: string;
}

/**
 * Compact top preview HUD displaying the active variant showcase title,
 * latest alternating move notation, 3-Check counters, or Crazyhouse/Bughouse reserves.
 */
export function VariantPreviewTopBar({
  variant,
  snapshot,
  label,
  moveSan,
  moveNumber,
  moverColor,
  pieceTheme,
}: VariantPreviewTopBarProps) {
  const moveLabel =
    moveSan && moverColor
      ? moverColor === "w"
        ? `${moveNumber}. ${moveSan}`
        : `${moveNumber}... ${moveSan}`
      : "Start";

  const showPockets = variant === "crazyhouse" || variant === "bughouse";

  const renderMiniPocket = (side: "w" | "b") => {
    const items = POCKET_SYMBOLS.filter((s) => (snapshot.pockets[side][s] ?? 0) > 0);
    if (items.length === 0) return null;
    return (
      <div className="flex items-center gap-0.5" data-testid={`preview-pocket-${side}`}>
        <span className="text-[10px] font-bold text-[var(--text-muted)] mr-0.5">
          {side === "w" ? "W" : "B"}
        </span>
        {items.map((sym) => {
          const count = snapshot.pockets[side][sym];
          return (
            <div
              key={`${side}-${sym}`}
              className="relative w-5 h-5 rounded border border-[var(--border)] bg-[var(--surface-alt)] flex items-center justify-center p-0.5"
            >
              <PreviewPieceImg code={side === "w" ? sym.toUpperCase() : sym} pieceTheme={pieceTheme} />
              {count > 1 && (
                <span className="absolute -top-1 -right-1 text-[8px] font-bold px-1 rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)] tabular-nums">
                  {count}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      data-testid="variant-preview-hud"
      className="w-full lg:absolute lg:-top-10 lg:left-0 lg:right-0 mb-2 lg:mb-0 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-sm text-xs z-30"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-bold text-[var(--text-primary)] truncate">{label}</span>
        <span
          data-testid="variant-preview-move"
          className="px-1.5 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] font-mono text-[11px] font-semibold text-[var(--text-secondary)] tabular-nums shrink-0"
        >
          {moveLabel}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {variant === "3check" && (
          <span
            data-testid="preview-3check-counts"
            className="px-2 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] font-mono text-[11px] font-bold text-[var(--text-primary)] tabular-nums"
          >
            Checks W {snapshot.checkCounts.w}/3 · B {snapshot.checkCounts.b}/3
          </span>
        )}

        {showPockets && (renderMiniPocket("w") || renderMiniPocket("b")) && (
          <div className="flex items-center gap-2">
            {renderMiniPocket("w")}
            {renderMiniPocket("b")}
          </div>
        )}

        {snapshot.isGameOver && snapshot.gameOverReason && (
          <span
            data-testid="preview-outcome"
            className="px-2 py-0.5 rounded bg-[var(--cta-bg)] text-[var(--cta-text)] font-bold text-[11px] whitespace-nowrap"
          >
            {snapshot.winnerColor === "w" ? "White wins" : snapshot.winnerColor === "b" ? "Black wins" : "Draw"} {snapshot.gameOverReason}
          </span>
        )}
      </div>
    </div>
  );
}

interface BughousePreviewPartnerCardProps {
  mainSnapshot: VariantGameSnapshot;
  partnerSnapshot: VariantGameSnapshot;
  boardTheme: string;
  pieceTheme: string;
  moveSan: string | null;
}

/**
 * Synchronized Board 2 showcase card rendered when previewing Bughouse,
 * illustrating how partner captures flow directly into Board 1 reserves.
 */
export function BughousePreviewPartnerCard({
  mainSnapshot,
  partnerSnapshot,
  boardTheme,
  pieceTheme,
  moveSan,
}: BughousePreviewPartnerCardProps) {
  const boardAsset = BOARD_THEME_ASSETS[boardTheme] ?? `/boards/${boardTheme}.png`;
  // Orient Board 2 from partner's perspective (Black at bottom)
  const rawRows = partnerSnapshot.board.map((r) =>
    r.map((p) => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null))
  );
  const visualRows = [...rawRows].reverse().map((r) => [...r].reverse());
  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const partnerLm = partnerSnapshot.lastMoveMeta;
  const mainLm = mainSnapshot.lastMoveMeta;
  const isDropOnMain = Boolean(mainLm && !mainLm.from && mainLm.to);
  const partnerCaptured = Boolean(partnerLm?.wasCapture);

  let statusText = "Captures on Board 2 pass into Board 1 teammate reserves.";
  if (isDropOnMain && moveSan) {
    statusText = `Board 1 drops partner capture (${moveSan}) directly with check.`;
  } else if (partnerCaptured) {
    statusText = "Partner captures on Board 2 — piece added to Board 1 reserve.";
  }

  return (
    <div
      data-testid="bughouse-preview-partner"
      className="w-full lg:w-[176px] xl:w-[188px] shrink-0 lg:mt-12 order-2 lg:order-1 mt-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-md p-2.5 flex flex-row lg:flex-col items-center lg:items-stretch gap-3 lg:gap-2"
    >
      <div className="hidden lg:flex items-center justify-between gap-1">
        <span className="text-[11px] font-bold text-[var(--text-primary)] truncate">
          Board 2 · Partner
        </span>
        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-secondary)] shrink-0">
          Black
        </span>
      </div>

      <div
        className="w-[88px] h-[88px] lg:w-full lg:h-auto lg:aspect-square shrink-0 rounded-lg overflow-hidden border border-[var(--border)] relative bg-cover bg-center"
        style={{ backgroundImage: `url('${boardAsset}')` }}
      >
        <div className="w-full h-full grid grid-cols-8 grid-rows-8">
          {visualRows.map((row, visR) =>
            row.map((code, visC) => {
              const logR = 7 - visR;
              const logC = 7 - visC;
              const sq = `${files[logC]}${8 - logR}`;
              const isLm = partnerLm?.from === sq || partnerLm?.to === sq;
              return (
                <div key={sq} className="relative flex items-center justify-center">
                  {isLm && <div className="absolute inset-0 bg-amber-300/35 pointer-events-none" />}
                  {code && (
                    <div className="relative z-10 w-[86%] h-[86%]">
                      <PreviewPieceImg code={code} pieceTheme={pieceTheme} />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 min-w-0 flex-1">
        <div className="flex lg:hidden items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-primary)]">
            Board 2 · Partner
          </span>
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-secondary)]">
            Black
          </span>
        </div>
        <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
          {statusText}
        </p>
        <div className="flex items-center flex-wrap gap-1.5 pt-0.5 text-[10px] font-medium text-[var(--text-muted)]">
          <span>Your Reserve:</span>
          <div className="flex items-center gap-1">
            {POCKET_SYMBOLS.filter((s) => (mainSnapshot.pockets.w[s] ?? 0) > 0).length === 0 ? (
              <span className="text-[var(--text-muted)]">Empty</span>
            ) : (
              POCKET_SYMBOLS.filter((s) => (mainSnapshot.pockets.w[s] ?? 0) > 0).map((s) => (
                <div
                  key={s}
                  className="relative w-5 h-5 rounded border border-[var(--border)] bg-[var(--surface-alt)] flex items-center justify-center p-0.5"
                >
                  <PreviewPieceImg code={s.toUpperCase()} pieceTheme={pieceTheme} />
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
