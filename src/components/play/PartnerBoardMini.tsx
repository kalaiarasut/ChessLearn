"use client";

import React from "react";
import themeManifest from "@/data/themeManifest.json";
import type { DropPieceSymbol, VariantGameSnapshot } from "@/lib/chess/variants";

const BOARD_THEME_ASSETS = themeManifest.boardAssets as Record<string, string>;
const PIECE_THEME_ASSETS = themeManifest.pieceAssets as Record<string, string>;

function MiniPieceIcon({ code, pieceTheme }: { code: string; pieceTheme: string }) {
  const isUpper = code === code.toUpperCase();
  const fileName = `${isUpper ? "w" : "b"}${code.toUpperCase()}`;
  return (
    <img
      src={`${PIECE_THEME_ASSETS[pieceTheme] ?? `/pieces/${pieceTheme}/150`}/${fileName}.png`}
      alt={code}
      draggable={false}
      className="w-full h-full object-contain select-none pointer-events-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.45)]"
    />
  );
}

interface PartnerBoardMiniProps {
  snapshot: VariantGameSnapshot;
  partnerName: string;
  opponentName: string;
  partnerIsWhite: boolean;
  partnerOnline: boolean;
  opponentOnline: boolean;
  partnerClockMs: number;
  opponentClockMs: number;
  boardTheme: string;
  pieceTheme: string;
  formatClock: (ms: number) => string;
  boardLabel: string;
}

export function PartnerBoardMini({
  snapshot,
  partnerName,
  opponentName,
  partnerIsWhite,
  partnerOnline,
  opponentOnline,
  partnerClockMs,
  opponentClockMs,
  boardTheme,
  pieceTheme,
  formatClock,
  boardLabel,
}: PartnerBoardMiniProps) {
  // Orient partner's mini-board so partner sits at the bottom and their opponent at the top
  const flipped = !partnerIsWhite;
  const rows = snapshot.board.map(r =>
    r.map(p => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null))
  );
  const visualRows = flipped ? [...rows].reverse().map(r => [...r].reverse()) : rows;

  const partnerColor = partnerIsWhite ? "w" : "b";
  const oppColor = partnerIsWhite ? "b" : "w";

  const renderPocketStrip = (color: "w" | "b") => {
    const syms: DropPieceSymbol[] = ["p", "n", "b", "r", "q"];
    const items = syms.filter(s => (snapshot.pockets[color][s] ?? 0) > 0);
    if (items.length === 0) return null;
    return (
      <div className="flex items-center gap-0.5">
        {items.map(s => {
          const count = snapshot.pockets[color][s];
          return (
            <div
              key={s}
              className="relative w-4 h-4 rounded bg-[var(--surface-alt)] border border-[var(--border)] flex items-center justify-center"
            >
              <MiniPieceIcon code={color === "w" ? s.toUpperCase() : s} pieceTheme={pieceTheme} />
              {count > 1 && (
                <span className="absolute -top-1 -right-1 text-[8px] font-bold px-0.5 rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)] tabular-nums">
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
      data-testid="partner-mini-board"
      className="flex flex-col rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] overflow-hidden"
    >
      {/* Top: Partner's Opponent */}
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              opponentOnline ? "bg-[var(--text-primary)]" : "bg-[var(--error-text)]"
            }`}
          />
          <span className="text-[11px] font-bold text-[var(--text-primary)] truncate">
            {opponentName}
          </span>
          {renderPocketStrip(oppColor)}
        </div>
        <span className="text-[11px] font-mono tabular-nums font-bold px-1.5 py-0.5 rounded bg-[var(--bg-alt)] border border-[var(--border)] text-[var(--text-primary)]">
          {formatClock(opponentClockMs)}
        </span>
      </div>

      {/* Mini Board */}
      <div className="relative w-full aspect-square max-w-[230px] mx-auto my-1.5 rounded-lg overflow-hidden border border-[var(--border)]">
        <img
          src={BOARD_THEME_ASSETS[boardTheme] ?? `/boards/${boardTheme}.png`}
          alt={`${boardLabel} preview`}
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="relative z-10 w-full h-full grid grid-cols-8 grid-rows-8">
          {visualRows.map((row, vr) =>
            row.map((code, vc) => {
              const lr = flipped ? 7 - vr : vr;
              const lc = flipped ? 7 - vc : vc;
              const sq = `${"abcdefgh"[lc]}${8 - lr}`;
              const isLast =
                snapshot.lastMoveMeta?.from === sq || snapshot.lastMoveMeta?.to === sq;
              return (
                <div
                  key={sq}
                  className={`relative flex items-center justify-center ${
                    isLast ? "bg-amber-300/35" : ""
                  }`}
                >
                  {code && <MiniPieceIcon code={code} pieceTheme={pieceTheme} />}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom: Partner */}
      <div className="flex items-center justify-between px-2.5 py-1.5 border-t border-[var(--border)] bg-[var(--surface)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              partnerOnline ? "bg-[var(--text-primary)]" : "bg-[var(--error-text)]"
            }`}
          />
          <span className="text-[11px] font-bold text-[var(--text-primary)] truncate">
            {partnerName} · Partner
          </span>
          {renderPocketStrip(partnerColor)}
        </div>
        <span className="text-[11px] font-mono tabular-nums font-bold px-1.5 py-0.5 rounded bg-[var(--bg-alt)] border border-[var(--border)] text-[var(--text-primary)]">
          {formatClock(partnerClockMs)}
        </span>
      </div>
    </div>
  );
}
