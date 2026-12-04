import { Chess, type Color, type Move, type PieceSymbol, type Square } from "chess.js";

export type OnlineVariantId =
  | "standard"
  | "chess960"
  | "kingOfTheHill"
  | "3check"
  | "atomic"
  | "crazyhouse"
  | "bughouse"
  | "horde"
  | "racingKings"
  | "custom";

export type DropPieceSymbol = "p" | "n" | "b" | "r" | "q";

export const VARIANT_INITIAL_FENS: Partial<Record<OnlineVariantId, string>> = {
  standard: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  horde: "rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1",
  racingKings: "8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1",
};

const KOT_HILLS = new Set<string>(["d4", "d5", "e4", "e5"]);
const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

export interface CrazyhousePockets {
  w: Record<DropPieceSymbol, number>;
  b: Record<DropPieceSymbol, number>;
}

export interface Chess960CastlingMeta {
  wKingStart: Square;
  wKingsideRookStart: Square | null;
  wQueensideRookStart: Square | null;
  bKingStart: Square;
  bKingsideRookStart: Square | null;
  bQueensideRookStart: Square | null;
  rights: { wK: boolean; wQ: boolean; bK: boolean; bQ: boolean };
}

export interface LastMoveMeta {
  from?: Square;
  to: Square;
  rookFrom?: Square;
  rookTo?: Square;
  wasCapture: boolean;
  wasCastle: boolean;
  wasPromotion: boolean;
}

export interface VariantGameSnapshot {
  variant: OnlineVariantId;
  initialFen: string;
  partnerPgn?: string | null;
  fen: string;
  turn: Color;
  history: string[];
  checkCounts: { w: number; b: number };
  pockets: CrazyhousePockets;
  chess960Castling: Chess960CastlingMeta | null;
  lastMoveMeta: LastMoveMeta | null;
  inCheck: boolean;
  isGameOver: boolean;
  winnerColor: Color | "draw" | null;
  gameOverReason: string | null;
  board: ReturnType<Chess["board"]>;
  chess: Chess;
}

function emptyPockets(): CrazyhousePockets {
  return {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
}

/**
 * Generates a valid FIDE Chess960 (Fischer Random) starting FEN:
 * - Bishops on opposite-colored squares
 * - King strictly between the two rooks
 */
export function generateChess960Fen(): string {
  const rank = new Array<string>(8).fill("");
  const darkSquares = [0, 2, 4, 6];
  const lightSquares = [1, 3, 5, 7];

  rank[darkSquares[Math.floor(Math.random() * 4)]] = "B";
  rank[lightSquares[Math.floor(Math.random() * 4)]] = "B";

  const emptyIndices = () =>
    rank.map((p, i) => (p === "" ? i : -1)).filter((i) => i !== -1);

  let empty = emptyIndices();
  rank[empty[Math.floor(Math.random() * empty.length)]] = "Q";

  for (let n = 0; n < 2; n++) {
    empty = emptyIndices();
    rank[empty[Math.floor(Math.random() * empty.length)]] = "N";
  }

  // Remaining 3 empty squares strictly get R, K, R left-to-right
  empty = emptyIndices();
  rank[empty[0]] = "R";
  rank[empty[1]] = "K";
  rank[empty[2]] = "R";

  const whiteBack = rank.join("");
  const blackBack = whiteBack.toLowerCase();
  return `${blackBack}/pppppppp/8/8/8/8/PPPPPPPP/${whiteBack} w KQkq - 0 1`;
}

export function normalizeVariantId(variant?: string | null): OnlineVariantId {
  switch (variant) {
    case "chess960":
    case "kingOfTheHill":
    case "3check":
    case "atomic":
    case "crazyhouse":
    case "bughouse":
    case "horde":
    case "racingKings":
    case "custom":
      return variant;
    default:
      return "standard";
  }
}

export function getDefaultFenForVariant(variant: OnlineVariantId, explicitFen?: string | null): string {
  if (explicitFen && explicitFen.trim()) return explicitFen.trim();
  return VARIANT_INITIAL_FENS[variant] ?? VARIANT_INITIAL_FENS.standard!;
}

/**
 * Extracts `[Variant "..."]`, `[FEN "..."]`, and clean SAN/drop tokens from PGN text
 * without calling chess.js strict PGN parser (which rejects non-standard FENs/drops).
 */
export function parsePgnData(pgn: string): {
  variantFromHeader: string | null;
  fenFromHeader: string | null;
  tokens: string[];
} {
  if (!pgn || !pgn.trim()) {
    return { variantFromHeader: null, fenFromHeader: null, tokens: [] };
  }

  const fenMatch = pgn.match(/\[FEN\s+"([^"]+)"\]/i);
  const variantMatch = pgn.match(/\[Variant\s+"([^"]+)"\]/i);

  const body = pgn
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/;[^\n]*/g, " ")
    .replace(/\d+\.+/g, " ")
    .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, " ")
    .trim();

  const tokens = body ? body.split(/\s+/).filter(Boolean) : [];
  return {
    variantFromHeader: variantMatch?.[1] ?? null,
    fenFromHeader: fenMatch?.[1] ?? null,
    tokens,
  };
}

export function buildVariantPgn(
  variant: OnlineVariantId,
  initialFen: string,
  tokens: string[]
): string {
  const headers: string[] = [];
  if (variant !== "standard") {
    headers.push(`[Variant "${variant}"]`);
  }
  const standardFen = VARIANT_INITIAL_FENS.standard!;
  if (initialFen && initialFen !== standardFen) {
    headers.push(`[FEN "${initialFen}"]`);
    headers.push(`[SetUp "1"]`);
  }

  const pairs: string[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const w = tokens[i];
    const b = tokens[i + 1];
    pairs.push(b ? `${moveNum}. ${w} ${b}` : `${moveNum}. ${w}`);
  }

  const movetext = pairs.join(" ");
  if (headers.length === 0) return movetext;
  return `${headers.join("\n")}\n\n${movetext}`;
}

function loadChessSafe(fen: string): Chess {
  const c = new Chess();
  c.load(fen, { skipValidation: true });
  return c;
}

function findKingSquare(chess: Chess, color: Color): Square | null {
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const piece = board[r][f];
      if (piece && piece.type === "k" && piece.color === color) {
        return piece.square;
      }
    }
  }
  return null;
}

function countColorPieces(chess: Chess, color: Color): number {
  let count = 0;
  for (const row of chess.board()) {
    for (const p of row) {
      if (p && p.color === color) count++;
    }
  }
  return count;
}

function updateFenTurnAndCastling(
  fen: string,
  options?: { resetEnPassant?: boolean; castlingStr?: string; incrementHalfmove?: boolean }
): string {
  const parts = fen.split(" ");
  if (parts.length < 6) return fen;
  const nextTurn = parts[1] === "w" ? "b" : "w";
  parts[1] = nextTurn;
  if (options?.castlingStr !== undefined) {
    parts[2] = options.castlingStr || "-";
  }
  if (options?.resetEnPassant) parts[3] = "-";
  if (options?.incrementHalfmove) {
    parts[4] = String((parseInt(parts[4] || "0", 10) || 0) + 1);
  }
  if (nextTurn === "w") {
    parts[5] = String((parseInt(parts[5] || "1", 10) || 1) + 1);
  }
  return parts.join(" ");
}

function parseChess960CastlingMeta(initialFen: string): Chess960CastlingMeta | null {
  const c = loadChessSafe(initialFen);
  const fenParts = initialFen.split(" ");
  const castleField = fenParts[2] || "";

  const findRookOnRank = (color: Color, rankNum: 1 | 8, kingFileIdx: number) => {
    let left: Square | null = null;
    let right: Square | null = null;
    for (let f = 0; f < 8; f++) {
      const sq = `${FILES[f]}${rankNum}` as Square;
      const p = c.get(sq);
      if (p && p.type === "r" && p.color === color) {
        if (f < kingFileIdx) left = sq;
        else if (f > kingFileIdx) right = sq;
      }
    }
    return { left, right };
  };

  const wKing = findKingSquare(c, "w");
  const bKing = findKingSquare(c, "b");
  if (!wKing || !bKing) return null;

  const wRooks = findRookOnRank("w", 1, FILES.indexOf(wKing[0]));
  const bRooks = findRookOnRank("b", 8, FILES.indexOf(bKing[0]));

  return {
    wKingStart: wKing,
    wKingsideRookStart: wRooks.right,
    wQueensideRookStart: wRooks.left,
    bKingStart: bKing,
    bKingsideRookStart: bRooks.right,
    bQueensideRookStart: bRooks.left,
    rights: {
      wK: castleField.includes("K") && Boolean(wRooks.right),
      wQ: castleField.includes("Q") && Boolean(wRooks.left),
      bK: castleField.includes("k") && Boolean(bRooks.right),
      bQ: castleField.includes("q") && Boolean(bRooks.left),
    },
  };
}

function formatCastlingRights(r: Chess960CastlingMeta["rights"]): string {
  const s = `${r.wK ? "K" : ""}${r.wQ ? "Q" : ""}${r.bK ? "k" : ""}${r.bQ ? "q" : ""}`;
  return s || "-";
}

function getChess960CastleTargets(
  chess: Chess,
  meta: Chess960CastlingMeta,
  color: Color
): Array<{ san: "O-O" | "O-O-O"; kingDest: Square; rookDest: Square; rookStart: Square; clickTargets: Square[] }> {
  if (chess.inCheck()) return [];

  const rankNum = color === "w" ? 1 : 8;
  const kingStart = color === "w" ? meta.wKingStart : meta.bKingStart;
  const kingOnStart = chess.get(kingStart);
  if (!kingOnStart || kingOnStart.type !== "k" || kingOnStart.color !== color) return [];

  const oppColor: Color = color === "w" ? "b" : "w";
  const result: Array<{ san: "O-O" | "O-O-O"; kingDest: Square; rookDest: Square; rookStart: Square; clickTargets: Square[] }> = [];

  const checkSide = (san: "O-O" | "O-O-O", rightAllowed: boolean, rookStart: Square | null, kingDestFile: "g" | "c", rookDestFile: "f" | "d") => {
    if (!rightAllowed || !rookStart) return;
    const rookPiece = chess.get(rookStart);
    if (!rookPiece || rookPiece.type !== "r" || rookPiece.color !== color) return;

    const kStartIdx = FILES.indexOf(kingStart[0]);
    const rStartIdx = FILES.indexOf(rookStart[0]);
    const kDestIdx = FILES.indexOf(kingDestFile);
    const rDestIdx = FILES.indexOf(rookDestFile);

    const minCorridor = Math.min(kStartIdx, rStartIdx, kDestIdx, rDestIdx);
    const maxCorridor = Math.max(kStartIdx, rStartIdx, kDestIdx, rDestIdx);

    for (let f = minCorridor; f <= maxCorridor; f++) {
      if (f === kStartIdx || f === rStartIdx) continue;
      const sq = `${FILES[f]}${rankNum}` as Square;
      if (chess.get(sq)) return;
    }

    const kMin = Math.min(kStartIdx, kDestIdx);
    const kMax = Math.max(kStartIdx, kDestIdx);
    for (let f = kMin; f <= kMax; f++) {
      const sq = `${FILES[f]}${rankNum}` as Square;
      if (chess.isAttacked(sq, oppColor)) return;
    }

    const kingDest = `${kingDestFile}${rankNum}` as Square;
    const rookDest = `${rookDestFile}${rankNum}` as Square;
    const clickTargets = Array.from(new Set<Square>([kingDest, rookStart]));
    result.push({ san, kingDest, rookDest, rookStart, clickTargets });
  };

  if (color === "w") {
    checkSide("O-O", meta.rights.wK, meta.wKingsideRookStart, "g", "f");
    checkSide("O-O-O", meta.rights.wQ, meta.wQueensideRookStart, "c", "d");
  } else {
    checkSide("O-O", meta.rights.bK, meta.bKingsideRookStart, "g", "f");
    checkSide("O-O-O", meta.rights.bQ, meta.bQueensideRookStart, "c", "d");
  }

  return result;
}

function applyAtomicExplosion(chess: Chess, toSquare: Square): {
  explodedWhiteKing: boolean;
  explodedBlackKing: boolean;
} {
  const fileIdx = FILES.indexOf(toSquare[0]);
  const rankNum = parseInt(toSquare[1], 10);

  let explodedWhiteKing = false;
  let explodedBlackKing = false;

  for (let df = -1; df <= 1; df++) {
    for (let dr = -1; dr <= 1; dr++) {
      const nf = fileIdx + df;
      const nr = rankNum + dr;
      if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
      const sq = `${FILES[nf]}${nr}` as Square;
      const target = chess.get(sq);
      if (!target) continue;
      if (df === 0 && dr === 0) {
        if (target.type === "k") {
          if (target.color === "w") explodedWhiteKing = true;
          else explodedBlackKing = true;
        }
        chess.remove(sq);
      } else if (target.type !== "p") {
        if (target.type === "k") {
          if (target.color === "w") explodedWhiteKing = true;
          else explodedBlackKing = true;
        }
        chess.remove(sq);
      }
    }
  }

  return { explodedWhiteKing, explodedBlackKing };
}

/**
 * Returns legal target moves from a square under the active variant's rules.
 */
export function getVariantLegalMoves(
  snapshot: VariantGameSnapshot,
  fromSquare: Square
): Array<{ to: Square; isCapture: boolean; isPromotion: boolean; castleSan?: "O-O" | "O-O-O" }> {
  if (snapshot.isGameOver) return [];

  const testChess = loadChessSafe(snapshot.fen);
  const rawMoves = testChess.moves({ square: fromSquare, verbose: true }) as Move[];
  const moverPiece = testChess.get(fromSquare);

  const isCustom960 =
    snapshot.variant === "chess960" &&
    snapshot.chess960Castling &&
    (snapshot.chess960Castling.wKingStart !== "e1" ||
      snapshot.chess960Castling.wKingsideRookStart !== "h1" ||
      snapshot.chess960Castling.wQueensideRookStart !== "a1");

  const filtered = rawMoves
    .filter((m) => {
      if (isCustom960 && (m.flags.includes("k") || m.flags.includes("q"))) {
        // Replace hardcoded standard-square castling from chess.js with exact Chess960 castling below
        return false;
      }

      if (snapshot.variant === "atomic") {
        // Kings can never capture in Atomic Chess
        if (m.piece === "k" && m.captured) return false;
        const sim = loadChessSafe(snapshot.fen);
        const moverColor = sim.turn();
        const played = sim.move({ from: m.from, to: m.to, promotion: m.promotion || "q" });
        if (!played) return false;
        if (played.captured) {
          const { explodedWhiteKing, explodedBlackKing } = applyAtomicExplosion(sim, played.to);
          if (moverColor === "w" && explodedWhiteKing) return false;
          if (moverColor === "b" && explodedBlackKing) return false;
          const oppKing = findKingSquare(sim, moverColor === "w" ? "b" : "w");
          if (oppKing && findKingSquare(sim, moverColor) && sim.inCheck()) return false;
        }
        return true;
      }

      if (snapshot.variant === "racingKings") {
        const sim = loadChessSafe(snapshot.fen);
        sim.move({ from: m.from, to: m.to, promotion: m.promotion || "q" });
        return !sim.inCheck();
      }

      return true;
    })
    .map((m) => ({
      to: m.to as Square,
      isCapture: Boolean(m.captured),
      isPromotion: Boolean(m.promotion),
    }));

  if (
    isCustom960 &&
    snapshot.chess960Castling &&
    moverPiece?.type === "k" &&
    moverPiece.color === testChess.turn()
  ) {
    const c960Castles = getChess960CastleTargets(
      testChess,
      snapshot.chess960Castling,
      testChess.turn()
    );
    const out: Array<{ to: Square; isCapture: boolean; isPromotion: boolean; castleSan?: "O-O" | "O-O-O" }> = [...filtered];
    const existingDest = new Set(out.map((o) => o.to));
    for (const c of c960Castles) {
      for (const targetSq of c.clickTargets) {
        if (!existingDest.has(targetSq)) {
          existingDest.add(targetSq);
          out.push({ to: targetSq, isCapture: false, isPromotion: false, castleSan: c.san });
        } else {
          // If king destination coincides with an existing legal non-castle step? Wait in Chess960 king might step 1 square to g1 (e.g. f1 -> g1)! Let king move win unless user clicks the rook square, or handle explicitly on rook square!
          if (targetSq === c.rookStart) {
            out.push({ to: targetSq, isCapture: false, isPromotion: false, castleSan: c.san });
          }
        }
      }
    }
    return out;
  }

  return filtered;
}

export function getVariantLegalDropSquares(
  snapshot: VariantGameSnapshot,
  piece: DropPieceSymbol
): Square[] {
  if (snapshot.isGameOver) return [];
  if (snapshot.variant !== "crazyhouse" && snapshot.variant !== "bughouse") return [];
  const color = snapshot.turn;
  if ((snapshot.pockets[color][piece] ?? 0) <= 0) return [];

  const legal: Square[] = [];
  const board = snapshot.board;

  for (let r = 0; r < 8; r++) {
    const rankNum = 8 - r;
    if (piece === "p" && (rankNum === 1 || rankNum === 8)) continue;
    for (let f = 0; f < 8; f++) {
      if (board[r][f] !== null) continue;
      const sq = `${FILES[f]}${rankNum}` as Square;
      const sim = loadChessSafe(snapshot.fen);
      sim.put({ type: piece, color }, sq);
      if (!sim.inCheck()) {
        legal.push(sq);
      }
    }
  }
  return legal;
}

/**
 * Computes reserve pieces generated by captures on a partner Bughouse board.
 * Remember partners play opposite colors, so a capture by partner side `mover`
 * delivers a piece of `oppositeColor(mover)` to the other board's `oppositeColor(mover)` pocket.
 */
function collectPartnerCapturedPockets(partnerPgn?: string | null): CrazyhousePockets {
  const pockets = emptyPockets();
  if (!partnerPgn || !partnerPgn.trim()) return pockets;

  const parsed = parsePgnData(partnerPgn);
  const partnerChess = loadChessSafe(getDefaultFenForVariant("standard", parsed.fenFromHeader));
  const promotedSquares = new Set<Square>();

  for (const token of parsed.tokens) {
    const mover = partnerChess.turn();
    const dropMatch = token.match(/^([PNBRQ])@([a-h][1-8])[+#]?$/i);
    if (dropMatch) {
      const pieceType = dropMatch[1].toLowerCase() as DropPieceSymbol;
      const targetSq = dropMatch[2].toLowerCase() as Square;
      if (!partnerChess.get(targetSq)) {
        partnerChess.put({ type: pieceType, color: mover }, targetSq);
        partnerChess.load(
          updateFenTurnAndCastling(partnerChess.fen(), { resetEnPassant: true, incrementHalfmove: true }),
          { skipValidation: true }
        );
      }
      continue;
    }

    let moveObj: Move | null = null;
    try {
      moveObj = partnerChess.move(token);
    } catch {
      moveObj = null;
    }
    if (!moveObj) break;

    if (moveObj.captured && moveObj.captured !== "k") {
      const wasPromoted = promotedSquares.has(moveObj.to);
      const dropSym = wasPromoted
        ? "p"
        : ((moveObj.captured === "p" ||
          moveObj.captured === "n" ||
          moveObj.captured === "b" ||
          moveObj.captured === "r" ||
          moveObj.captured === "q"
            ? moveObj.captured
            : "p") as DropPieceSymbol);
      const recipientColor: Color = mover === "w" ? "b" : "w";
      pockets[recipientColor][dropSym] += 1;
    }

    promotedSquares.delete(moveObj.to);
    if (promotedSquares.has(moveObj.from)) {
      promotedSquares.delete(moveObj.from);
      if (!moveObj.promotion) promotedSquares.add(moveObj.to);
    }
    if (moveObj.promotion) {
      promotedSquares.add(moveObj.to);
    }
  }

  return pockets;
}

/**
 * Reconstructs the complete variant state from PGN + variant + optional initialFen (+ partnerPgn for Bughouse).
 */
export function replayVariantGame(args: {
  variant?: string | null;
  pgn?: string | null;
  initialFen?: string | null;
  partnerPgn?: string | null;
}): VariantGameSnapshot {
  const parsed = parsePgnData(args.pgn || "");
  const variant = normalizeVariantId(args.variant ?? parsed.variantFromHeader);
  const initialFen = getDefaultFenForVariant(variant, args.initialFen ?? parsed.fenFromHeader);

  const chess = loadChessSafe(initialFen);
  const history: string[] = [];
  const checkCounts = { w: 0, b: 0 };
  const pockets =
    variant === "bughouse" ? collectPartnerCapturedPockets(args.partnerPgn) : emptyPockets();
  const promotedSquares = new Set<Square>();
  const c960Meta = variant === "chess960" ? parseChess960CastlingMeta(initialFen) : null;

  let isGameOver = false;
  let winnerColor: Color | "draw" | null = null;
  let gameOverReason: string | null = null;
  let missingKingExploded = false;
  let lastMoveMeta: LastMoveMeta | null = null;

  for (const token of parsed.tokens) {
    if (isGameOver) break;
    const mover = chess.turn();

    // Crazyhouse / Bughouse drop syntax e.g. "N@f3" or "P@e4"
    const dropMatch = token.match(/^([PNBRQ])@([a-h][1-8])[+#]?$/i);
    if (dropMatch && (variant === "crazyhouse" || variant === "bughouse")) {
      const pieceType = dropMatch[1].toLowerCase() as DropPieceSymbol;
      const targetSq = dropMatch[2].toLowerCase() as Square;
      if (pockets[mover][pieceType] <= 0 || chess.get(targetSq)) continue;

      chess.put({ type: pieceType, color: mover }, targetSq);
      chess.load(updateFenTurnAndCastling(chess.fen(), { resetEnPassant: true, incrementHalfmove: true }), {
        skipValidation: true,
      });
      pockets[mover][pieceType] -= 1;
      history.push(`${pieceType.toUpperCase()}@${targetSq}`);
      lastMoveMeta = {
        to: targetSq,
        wasCapture: false,
        wasCastle: false,
        wasPromotion: false,
      };

      if (chess.isCheckmate()) {
        isGameOver = true;
        winnerColor = mover;
        gameOverReason = "by Checkmate";
      } else if (chess.isStalemate()) {
        isGameOver = true;
        winnerColor = "draw";
        gameOverReason = "by Stalemate";
      }
      continue;
    }

    // Chess960 O-O / O-O-O castling when starting squares are non-standard
    const strippedSan = token.replace(/[+#]$/, "");
    if (
      variant === "chess960" &&
      c960Meta &&
      (strippedSan === "O-O" || strippedSan === "O-O-O") &&
      (c960Meta.wKingStart !== "e1" ||
        c960Meta.wKingsideRookStart !== "h1" ||
        c960Meta.wQueensideRookStart !== "a1")
    ) {
      const options = getChess960CastleTargets(chess, c960Meta, mover);
      const chosen = options.find((o) => o.san === strippedSan);
      if (!chosen) break;

      const kingStart = mover === "w" ? c960Meta.wKingStart : c960Meta.bKingStart;
      chess.remove(kingStart);
      chess.remove(chosen.rookStart);
      chess.put({ type: "k", color: mover }, chosen.kingDest);
      chess.put({ type: "r", color: mover }, chosen.rookDest);
      if (mover === "w") {
        c960Meta.rights.wK = false;
        c960Meta.rights.wQ = false;
      } else {
        c960Meta.rights.bK = false;
        c960Meta.rights.bQ = false;
      }
      chess.load(
        updateFenTurnAndCastling(chess.fen(), {
          resetEnPassant: true,
          castlingStr: formatCastlingRights(c960Meta.rights),
          incrementHalfmove: true,
        }),
        { skipValidation: true }
      );
      history.push(strippedSan);
      lastMoveMeta = {
        from: kingStart,
        to: chosen.kingDest,
        rookFrom: chosen.rookStart,
        rookTo: chosen.rookDest,
        wasCapture: false,
        wasCastle: true,
        wasPromotion: false,
      };

      if (chess.isCheckmate()) {
        isGameOver = true;
        winnerColor = mover;
        gameOverReason = "by Checkmate";
      } else if (chess.isStalemate()) {
        isGameOver = true;
        winnerColor = "draw";
        gameOverReason = "by Stalemate";
      }
      continue;
    }

    let moveObj: Move | null = null;
    try {
      moveObj = chess.move(token);
    } catch {
      moveObj = null;
    }
    if (!moveObj) break;

    history.push(moveObj.san);
    const isCastleStd = moveObj.flags.includes("k") || moveObj.flags.includes("q");
    lastMoveMeta = {
      from: moveObj.from as Square,
      to: moveObj.to as Square,
      rookFrom: moveObj.flags.includes("k") ? (mover === "w" ? "h1" : "h8") : moveObj.flags.includes("q") ? (mover === "w" ? "a1" : "a8") : undefined,
      rookTo: moveObj.flags.includes("k") ? (mover === "w" ? "f1" : "f8") : moveObj.flags.includes("q") ? (mover === "w" ? "d1" : "d8") : undefined,
      wasCapture: Boolean(moveObj.captured),
      wasCastle: isCastleStd,
      wasPromotion: Boolean(moveObj.promotion),
    };

    // Update Chess960 castling rights if tracked
    if (c960Meta) {
      if (moveObj.piece === "k") {
        if (mover === "w") {
          c960Meta.rights.wK = false;
          c960Meta.rights.wQ = false;
        } else {
          c960Meta.rights.bK = false;
          c960Meta.rights.bQ = false;
        }
      }
      if (moveObj.from === c960Meta.wKingsideRookStart || moveObj.to === c960Meta.wKingsideRookStart) {
        c960Meta.rights.wK = false;
      }
      if (moveObj.from === c960Meta.wQueensideRookStart || moveObj.to === c960Meta.wQueensideRookStart) {
        c960Meta.rights.wQ = false;
      }
      if (moveObj.from === c960Meta.bKingsideRookStart || moveObj.to === c960Meta.bKingsideRookStart) {
        c960Meta.rights.bK = false;
      }
      if (moveObj.from === c960Meta.bQueensideRookStart || moveObj.to === c960Meta.bQueensideRookStart) {
        c960Meta.rights.bQ = false;
      }
    }

    // Crazyhouse pocket capture (promoted pawns captured revert back to regular pawns!)
    if (variant === "crazyhouse" && moveObj.captured && moveObj.captured !== "k") {
      const wasPromotedTarget = promotedSquares.has(moveObj.to);
      const dropSym = wasPromotedTarget
        ? "p"
        : ((moveObj.captured === "p" ||
          moveObj.captured === "n" ||
          moveObj.captured === "b" ||
          moveObj.captured === "r" ||
          moveObj.captured === "q"
            ? moveObj.captured
            : "p") as DropPieceSymbol);
      pockets[mover][dropSym] += 1;
    }
    promotedSquares.delete(moveObj.to);
    if (promotedSquares.has(moveObj.from)) {
      promotedSquares.delete(moveObj.from);
      if (!moveObj.promotion) promotedSquares.add(moveObj.to);
    }
    if (moveObj.promotion) {
      promotedSquares.add(moveObj.to);
    }

    // Atomic capture explosion
    if (variant === "atomic" && moveObj.captured) {
      const { explodedWhiteKing, explodedBlackKing } = applyAtomicExplosion(chess, moveObj.to);
      chess.load(chess.fen(), { skipValidation: true });
      if (explodedWhiteKing && !explodedBlackKing) {
        isGameOver = true;
        missingKingExploded = true;
        winnerColor = "b";
        gameOverReason = "by Atomic Explosion";
        continue;
      }
      if (explodedBlackKing && !explodedWhiteKing) {
        isGameOver = true;
        missingKingExploded = true;
        winnerColor = "w";
        gameOverReason = "by Atomic Explosion";
        continue;
      }
    }

    // King of the Hill
    if (variant === "kingOfTheHill" && moveObj.piece === "k" && KOT_HILLS.has(moveObj.to)) {
      isGameOver = true;
      winnerColor = mover;
      gameOverReason = "by King of the Hill";
      continue;
    }

    // 3-Check
    const givesCheck =
      variant === "horde" && chess.turn() === "w" ? false : chess.inCheck();
    if (variant === "3check" && givesCheck) {
      checkCounts[mover] += 1;
      if (checkCounts[mover] >= 3) {
        isGameOver = true;
        winnerColor = mover;
        gameOverReason = "by 3-Check";
        continue;
      }
    }

    // Horde: Black wins if all White pawns/pieces are captured
    if (variant === "horde" && countColorPieces(chess, "w") === 0) {
      isGameOver = true;
      winnerColor = "b";
      gameOverReason = "by All Pieces Captured";
      continue;
    }

    // Racing Kings: first king to rank 8 (Black gets 1 equalizing reply if White arrived on the prior half-move)
    if (variant === "racingKings") {
      const wKing = findKingSquare(chess, "w");
      const bKing = findKingSquare(chess, "b");
      const wOn8 = Boolean(wKing && wKing.endsWith("8"));
      const bOn8 = Boolean(bKing && bKing.endsWith("8"));
      if (mover === "b" && wOn8 && bOn8) {
        isGameOver = true;
        winnerColor = "draw";
        gameOverReason = "by Racing Kings Draw";
        continue;
      }
      if (mover === "b" && wOn8 && !bOn8) {
        isGameOver = true;
        winnerColor = "w";
        gameOverReason = "by Racing Kings";
        continue;
      }
      if (mover === "b" && bOn8 && !wOn8) {
        isGameOver = true;
        winnerColor = "b";
        gameOverReason = "by Racing Kings";
        continue;
      }
      if (mover === "w" && wOn8) {
        const bMoves = chess.moves({ verbose: true }) as Move[];
        const bCanReach8 = bMoves.some((bm) => {
          if (bm.piece !== "k" || !bm.to.endsWith("8")) return false;
          const sim = loadChessSafe(chess.fen());
          sim.move({ from: bm.from, to: bm.to });
          return !sim.inCheck();
        });
        if (!bCanReach8) {
          isGameOver = true;
          winnerColor = "w";
          gameOverReason = "by Racing Kings";
          continue;
        }
      }
    }

    // Standard terminal checks (with Horde white missing-king guard)
    if (variant === "horde" && chess.turn() === "w") {
      if (chess.moves().length === 0) {
        isGameOver = true;
        winnerColor = "draw";
        gameOverReason = "by Stalemate";
      }
    } else if (chess.isCheckmate()) {
      isGameOver = true;
      winnerColor = mover;
      gameOverReason = "by Checkmate";
    } else if (chess.isStalemate()) {
      isGameOver = true;
      winnerColor = "draw";
      gameOverReason = "by Stalemate";
    } else if (chess.isThreefoldRepetition()) {
      isGameOver = true;
      winnerColor = "draw";
      gameOverReason = "by Repetition";
    } else if (chess.isInsufficientMaterial() && variant !== "horde" && variant !== "racingKings") {
      isGameOver = true;
      winnerColor = "draw";
      gameOverReason = "by Insufficient Material";
    } else if (chess.isDraw() && variant !== "horde" && variant !== "racingKings") {
      isGameOver = true;
      winnerColor = "draw";
      gameOverReason = "by Draw";
    }
  }

  const currentInCheck =
    missingKingExploded || (variant === "horde" && chess.turn() === "w")
      ? false
      : chess.inCheck();

  return {
    variant,
    initialFen,
    partnerPgn: args.partnerPgn ?? null,
    fen: chess.fen(),
    turn: chess.turn(),
    history,
    checkCounts,
    pockets,
    chess960Castling: c960Meta,
    lastMoveMeta,
    inCheck: currentInCheck,
    isGameOver,
    winnerColor,
    gameOverReason,
    board: chess.board(),
    chess,
  };
}

/**
 * Applies a player move or Crazyhouse drop on top of an existing VariantGameSnapshot,
 * returning the next updated snapshot + normalized PGN if valid, or null if illegal.
 */
export function applyVariantMove(
  snapshot: VariantGameSnapshot,
  input:
    | { type: "move"; from: Square; to: Square; promotion?: PieceSymbol }
    | { type: "drop"; piece: DropPieceSymbol; to: Square }
): {
  next: VariantGameSnapshot;
  pgn: string;
  token: string;
  wasCapture: boolean;
  wasCastle: boolean;
  wasPromotion: boolean;
  rookFrom?: Square;
  rookTo?: Square;
} | null {
  if (snapshot.isGameOver) return null;

  if (input.type === "drop") {
    const legalDrops = getVariantLegalDropSquares(snapshot, input.piece);
    if (!legalDrops.includes(input.to)) return null;
    const token = `${input.piece.toUpperCase()}@${input.to}`;
    const nextTokens = [...snapshot.history, token];
    const pgn = buildVariantPgn(snapshot.variant, snapshot.initialFen, nextTokens);
    const next = replayVariantGame({
      variant: snapshot.variant,
      initialFen: snapshot.initialFen,
      partnerPgn: snapshot.partnerPgn,
      pgn,
    });
    return {
      next,
      pgn,
      token,
      wasCapture: false,
      wasCastle: false,
      wasPromotion: false,
    };
  }

  const legalList = getVariantLegalMoves(snapshot, input.from).filter((m) => m.to === input.to);
  if (legalList.length === 0) return null;
  // Prefer rook-target castling when user explicitly drags/clicks onto their Chess960 rook square
  const castleChoice =
    legalList.find((m) => m.castleSan && snapshot.chess.get(input.to)?.color === snapshot.turn) ??
    legalList.find((m) => m.castleSan);
  const legal = castleChoice ?? legalList[0];

  if (legal.castleSan && snapshot.variant === "chess960" && snapshot.chess960Castling) {
    const options = getChess960CastleTargets(
      snapshot.chess,
      snapshot.chess960Castling,
      snapshot.turn
    );
    const matched = options.find((o) => o.san === legal.castleSan);
    if (!matched) return null;
    const nextTokens = [...snapshot.history, matched.san];
    const pgn = buildVariantPgn(snapshot.variant, snapshot.initialFen, nextTokens);
    const next = replayVariantGame({
      variant: snapshot.variant,
      initialFen: snapshot.initialFen,
      partnerPgn: snapshot.partnerPgn,
      pgn,
    });
    return {
      next,
      pgn,
      token: matched.san,
      wasCapture: false,
      wasCastle: true,
      wasPromotion: false,
      rookFrom: matched.rookStart,
      rookTo: matched.rookDest,
    };
  }

  const sim = loadChessSafe(snapshot.fen);
  let played: Move | null = null;
  try {
    played = sim.move({
      from: input.from,
      to: input.to,
      promotion: legal.isPromotion ? (input.promotion || "q") : undefined,
    });
  } catch {
    return null;
  }
  if (!played) return null;

  const nextTokens = [...snapshot.history, played.san];
  const pgn = buildVariantPgn(snapshot.variant, snapshot.initialFen, nextTokens);
  const next = replayVariantGame({
    variant: snapshot.variant,
    initialFen: snapshot.initialFen,
    pgn,
  });

  let rookFrom: Square | undefined;
  let rookTo: Square | undefined;
  if (played.flags.includes("k")) {
    rookFrom = played.color === "w" ? "h1" : "h8";
    rookTo = played.color === "w" ? "f1" : "f8";
  } else if (played.flags.includes("q")) {
    rookFrom = played.color === "w" ? "a1" : "a8";
    rookTo = played.color === "w" ? "d1" : "d8";
  }

  return {
    next,
    pgn,
    token: played.san,
    wasCapture: Boolean(played.captured),
    wasCastle: played.flags.includes("k") || played.flags.includes("q"),
    wasPromotion: Boolean(played.promotion),
    rookFrom,
    rookTo,
  };
}
