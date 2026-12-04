import type { OnlineVariantId, VariantGameSnapshot } from "@/lib/chess/variants";
import { VARIANT_INITIAL_FENS, parsePgnData, replayVariantGame } from "@/lib/chess/variants";

export interface VariantShowcaseDefinition {
  id: string;
  label: string;
  initialFen?: string;
  pgn: string;
  partnerPgn?: string;
}

export interface VariantShowcaseFrame {
  snapshot: VariantGameSnapshot;
  partnerSnapshot: VariantGameSnapshot | null;
  moveSan: string | null;
  moveNumber: number;
  moverColor: "w" | "b" | null;
  label: string;
  cycleLabel: string;
  isEndPause: boolean;
}

/**
 * Curated, rules-verified showcase games for every Custom Challenge variant.
 * Every sequence strictly alternates White -> Black (one move per turn),
 * demonstrates the variant's signature mechanic, and runs through `replayVariantGame`.
 */
export const VARIANT_SHOWCASES: Record<Exclude<OnlineVariantId, "custom">, VariantShowcaseDefinition[]> = {
  standard: [
    {
      id: "standard-setup",
      label: "Standard · Classical Setup",
      initialFen: VARIANT_INITIAL_FENS.standard,
      pgn: "",
    },
  ],
  chess960: [
    {
      id: "chess960-kingside",
      label: "Chess960 · Setup #1 (O-O)",
      initialFen: "brknqbnr/pppppppp/8/8/8/8/PPPPPPPP/BRKNQBNR w KQkq - 0 1",
      pgn: "1. Nf3 Nf6 2. e4 e5 3. Bd3 Bc5 4. Nc3 Nc6 5. Qe2 Qe7 6. O-O",
    },
    {
      id: "chess960-queenside",
      label: "Chess960 · Setup #2 (O-O-O)",
      initialFen: "nrbqkbrn/pppppppp/8/8/8/8/PPPPPPPP/NRBQKBRN w KQkq - 0 1",
      pgn: "1. b3 b6 2. Bb2 Bb7 3. e3 e6 4. Qe2 Qe7 5. O-O-O",
    },
    {
      id: "chess960-sprint-castle",
      label: "Chess960 · Setup #3 (O-O-O)",
      initialFen: "qrknbbnr/pppppppp/8/8/8/8/PPPPPPPP/QRKNBBNR w KQkq - 0 1",
      pgn: "1. Nc3 Nc6 2. d4 d5 3. Nf3 Nf6 4. O-O-O",
    },
  ],
  kingOfTheHill: [
    {
      id: "koth-center-storm",
      label: "King of the Hill · Center Win",
      pgn: "1. e4 e5 2. Ke2 Nf6 3. Ke3 Bc5+ 4. d4 Bxd4+ 5. Qxd4 exd4+ 6. Kxd4",
    },
  ],
  crazyhouse: [
    {
      id: "crazyhouse-pocket-drops",
      label: "Crazyhouse · Capture & Drop",
      pgn: "1. e4 d5 2. exd5 Qxd5 3. Nc3 Qe5+ 4. P@e2 Bg4 5. Nf3 Bxf3 6. gxf3 P@d4 7. B@c4",
    },
  ],
  bughouse: [
    {
      id: "bughouse-team-transfer",
      label: "Bughouse · 2v2 Partner Feed",
      partnerPgn: "1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Nxd4 5. Be3 Bc5",
      pgn: "1. e4 e5 2. Nf3 f6 3. Nxe5 c6 4. Qh5+ Ke7 5. Qf7+ Kd6 6. N@c4+",
    },
  ],
  "3check": [
    {
      id: "3check-triple-attack",
      label: "3-Check · 3 Checks Wins",
      pgn: "1. e4 e5 2. Bc4 c6 3. Bxf7+ Kxf7 4. Qh5+ Ke7 5. Qxe5+",
    },
  ],
  atomic: [
    {
      id: "atomic-blast",
      label: "Atomic · Blast Radius",
      pgn: "1. e4 e5 2. Bc4 Nc6 3. Nf3 Nf6 4. Nxe5 h6 5. Bxf7+",
    },
  ],
  horde: [
    {
      id: "horde-pawn-swarm",
      label: "Horde · 36-Pawn Swarm",
      pgn: "1. e5 d5 2. a5 Nc6 3. h5 Nxe5 4. f6 Nxf3 5. gxf3 dxc4 6. bxc4 e6 7. d5 exd5 8. cxd5",
    },
  ],
  racingKings: [
    {
      id: "racing-kings-sprint",
      label: "Racing Kings · Race to 8th Rank",
      pgn: "1. Kg3 Ka3 2. Kf4 Kb3 3. Ke5 Ka4 4. Kf6 Kb5 5. Ke7 Kc6 6. Kf8",
    },
  ],
};

function formatSlicePgn(tokens: string[], count: number): string {
  const slice = tokens.slice(0, count);
  const parts: string[] = [];
  for (let i = 0; i < slice.length; i++) {
    if (i % 2 === 0) parts.push(`${Math.floor(i / 2) + 1}.`);
    parts.push(slice[i]);
  }
  return parts.join(" ");
}

/**
 * Precomputes every legal snapshot frame (ply 0..N plus a hold frame on the punchline)
 * for a given variant showcase definition so UI previews render zero invalid states.
 */
export function buildVariantShowcaseFrames(
  variant: Exclude<OnlineVariantId, "custom">,
  def: VariantShowcaseDefinition,
  cycleCount = 1
): VariantShowcaseFrame[] {
  const { tokens } = parsePgnData(def.pgn);
  const { tokens: partnerTokens } = parsePgnData(def.partnerPgn || "");
  const initialFen = def.initialFen ?? VARIANT_INITIAL_FENS[variant];
  const frames: VariantShowcaseFrame[] = [];

  for (let ply = 0; ply <= tokens.length; ply++) {
    const pgn = formatSlicePgn(tokens, ply);
    const partnerSliceCount = Math.min(ply, partnerTokens.length);
    const partnerPgn = partnerTokens.length > 0 ? formatSlicePgn(partnerTokens, partnerSliceCount) : undefined;

    const snapshot = replayVariantGame({
      variant,
      initialFen,
      pgn,
      partnerPgn,
    });

    const partnerSnapshot =
      variant === "bughouse"
        ? replayVariantGame({
            variant: "standard",
            initialFen: VARIANT_INITIAL_FENS.standard,
            pgn: partnerPgn ?? "",
          })
        : null;

    const moveSan = ply > 0 ? tokens[ply - 1] : null;
    const moverColor = ply > 0 ? ((ply - 1) % 2 === 0 ? "w" : "b") : null;
    const moveNumber = ply > 0 ? Math.floor((ply - 1) / 2) + 1 : 0;

    frames.push({
      snapshot,
      partnerSnapshot,
      moveSan,
      moveNumber,
      moverColor,
      label: def.label,
      cycleLabel: cycleCount > 1 ? def.label : def.label,
      isEndPause: false,
    });
  }

  // Hold the concluding frame for one extra beat when there are moves so users can read the finish state.
  if (frames.length > 1) {
    const last = frames[frames.length - 1];
    frames.push({ ...last, isEndPause: true });
  }

  return frames;
}

/**
 * Returns the 3x3 square coordinates centered at `centerSquare` for Atomic blast visualization.
 */
export function getAtomicBlastRadiusSquares(centerSquare: string): string[] {
  if (!centerSquare || centerSquare.length < 2) return [];
  const files = "abcdefgh";
  const fileIdx = files.indexOf(centerSquare[0]);
  const rankNum = parseInt(centerSquare[1], 10);
  if (fileIdx === -1 || Number.isNaN(rankNum)) return [];

  const squares: string[] = [];
  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const nf = fileIdx + df;
      const nr = rankNum + dr;
      if (nf >= 0 && nf <= 7 && nr >= 1 && nr <= 8) {
        squares.push(`${files[nf]}${nr}`);
      }
    }
  }
  return squares;
}
