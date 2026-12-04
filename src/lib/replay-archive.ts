import { Chess } from "chess.js";

export type ReplayOutcome = "win" | "loss" | "draw";
export type ReplaySource = "bot" | "pgn" | "chesscom" | "extension";

export type ReplayArchiveEntry = {
  id: string;
  createdAt: string;
  finalFen: string;
  fenHistory: string[];
  sanMoves: string[];
  moveCount: number;
  timeControlMinutes: number;
  playerSide: "w" | "b" | "bot-vs-bot";
  opponentLabel: string;
  outcome: ReplayOutcome;
  outcomeLabel: string;
  title: string;
  reason: string;
  resultTag: "1-0" | "0-1" | "1/2-1/2";
  whiteLabel: string;
  blackLabel: string;
  source?: ReplaySource;
  externalUrl?: string;
  timeClass?: string;
  whiteRating?: number;
  blackRating?: number;
  openingName?: string;
  pgn?: string;
};

export const REPLAY_ARCHIVE_STORAGE_KEY = "ChessLearn.bot.replayArchive.v1";
export const CHESSCOM_USERNAME_STORAGE_KEY = "ChessLearn.chesscom.username.v1";
export const REPLAY_ARCHIVE_MAX_ITEMS = 60;

export const createReplaySessionId = () =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

export function normalizeReplayEntry(value: unknown): ReplayArchiveEntry | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const entry = value as Partial<ReplayArchiveEntry>;
  if (
    typeof entry.id !== "string" ||
    typeof entry.createdAt !== "string" ||
    typeof entry.finalFen !== "string" ||
    !Array.isArray(entry.fenHistory) ||
    !Array.isArray(entry.sanMoves)
  ) {
    return null;
  }

  try {
    new Chess(entry.finalFen);
  } catch {
    return null;
  }

  const normalized: ReplayArchiveEntry = {
    id: entry.id.slice(0, 120),
    createdAt: entry.createdAt,
    finalFen: entry.finalFen,
    fenHistory: entry.fenHistory
      .filter((fenValue): fenValue is string => typeof fenValue === "string")
      .slice(0, 600),
    sanMoves: entry.sanMoves
      .filter((move): move is string => typeof move === "string")
      .slice(0, 600),
    moveCount: typeof entry.moveCount === "number" ? entry.moveCount : 0,
    timeControlMinutes:
      typeof entry.timeControlMinutes === "number" ? entry.timeControlMinutes : 10,
    playerSide:
      entry.playerSide === "w" ||
      entry.playerSide === "b" ||
      entry.playerSide === "bot-vs-bot"
        ? entry.playerSide
        : "w",
    opponentLabel:
      typeof entry.opponentLabel === "string" ? entry.opponentLabel : "Stockfish",
    outcome:
      entry.outcome === "win" ||
      entry.outcome === "loss" ||
      entry.outcome === "draw"
        ? entry.outcome
        : "draw",
    outcomeLabel:
      typeof entry.outcomeLabel === "string" ? entry.outcomeLabel : "Draw",
    title: typeof entry.title === "string" ? entry.title : "Game",
    reason: typeof entry.reason === "string" ? entry.reason : "Game ended",
    resultTag:
      entry.resultTag === "1-0" ||
      entry.resultTag === "0-1" ||
      entry.resultTag === "1/2-1/2"
        ? entry.resultTag
        : "1/2-1/2",
    whiteLabel: typeof entry.whiteLabel === "string" ? entry.whiteLabel : "White",
    blackLabel: typeof entry.blackLabel === "string" ? entry.blackLabel : "Black",
  };

  if (
    entry.source === "bot" ||
    entry.source === "pgn" ||
    entry.source === "chesscom" ||
    entry.source === "extension"
  ) {
    normalized.source = entry.source;
  }
  if (typeof entry.externalUrl === "string" && entry.externalUrl.length > 0) {
    normalized.externalUrl = entry.externalUrl.slice(0, 300);
  }
  if (typeof entry.timeClass === "string" && entry.timeClass.length > 0) {
    normalized.timeClass = entry.timeClass.slice(0, 40);
  }
  if (typeof entry.whiteRating === "number" && Number.isFinite(entry.whiteRating)) {
    normalized.whiteRating = Math.round(entry.whiteRating);
  }
  if (typeof entry.blackRating === "number" && Number.isFinite(entry.blackRating)) {
    normalized.blackRating = Math.round(entry.blackRating);
  }
  if (typeof entry.openingName === "string" && entry.openingName.length > 0) {
    normalized.openingName = entry.openingName.slice(0, 140);
  }
  if (typeof entry.pgn === "string" && entry.pgn.length > 0) {
    normalized.pgn = entry.pgn.slice(0, 20000);
  }

  return normalized;
}

export function safeParseReplayArchive(
  serializedArchive: string | null
): ReplayArchiveEntry[] {
  if (!serializedArchive) {
    return [];
  }

  try {
    const parsed = JSON.parse(serializedArchive) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .map(normalizeReplayEntry)
      .filter((entry): entry is ReplayArchiveEntry => entry !== null)
      .sort(
        (left, right) =>
          new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
      )
      .slice(0, REPLAY_ARCHIVE_MAX_ITEMS);
  } catch {
    return [];
  }
}

export function mergeReplayArchives(
  localEntries: ReplayArchiveEntry[],
  serverEntries: ReplayArchiveEntry[]
): ReplayArchiveEntry[] {
  const byId = new Map<string, ReplayArchiveEntry>();

  for (const entry of [...serverEntries, ...localEntries]) {
    const existing = byId.get(entry.id);
    if (
      !existing ||
      new Date(entry.createdAt).getTime() >= new Date(existing.createdAt).getTime()
    ) {
      byId.set(entry.id, entry);
    }
  }

  return [...byId.values()]
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    )
    .slice(0, REPLAY_ARCHIVE_MAX_ITEMS);
}

function parseTimeControlMinutes(timeControlHeader?: string): number {
  if (!timeControlHeader) return 10;
  const baseSeconds = Number.parseInt(timeControlHeader.split("+")[0] ?? "", 10);
  if (!Number.isFinite(baseSeconds) || baseSeconds <= 0) return 10;
  return Math.max(1, Math.round(baseSeconds / 60));
}

function parseOpeningFromEcoUrl(ecoUrl?: string): string | undefined {
  if (!ecoUrl) return undefined;
  try {
    const url = new URL(ecoUrl);
    const segment = url.pathname.split("/").filter(Boolean).pop();
    if (!segment) return undefined;
    return decodeURIComponent(segment).replace(/[-_]+/g, " ");
  } catch {
    return undefined;
  }
}

function extractChessComGameId(url?: string): string | null {
  if (!url) return null;
  const match = url.match(/chess\.com\/(?:game\/(?:live|daily)\/|live\/game\/)(\d+)/i);
  return match?.[1] ?? null;
}

function parsePgnDateIso(dateHeader?: string, timeHeader?: string): string {
  if (!dateHeader || !/^\d{4}\.\d{2}\.\d{2}$/.test(dateHeader)) {
    return new Date().toISOString();
  }
  const isoDate = dateHeader.replace(/\./g, "-");
  const isoTime =
    timeHeader && /^\d{2}:\d{2}:\d{2}$/.test(timeHeader) ? timeHeader : "12:00:00";
  const parsed = new Date(`${isoDate}T${isoTime}Z`);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

export type ParsePgnOptions = {
  id?: string;
  createdAt?: string;
  source?: ReplaySource;
  focusUsername?: string;
  externalUrl?: string;
  timeClass?: string;
  whiteRating?: number;
  blackRating?: number;
  title?: string;
  reason?: string;
};

export function parsePgnToReplayEntry(
  rawPgn: string,
  options: ParsePgnOptions = {}
): ReplayArchiveEntry {
  const trimmedPgn = rawPgn.trim();
  if (!trimmedPgn) {
    throw new Error("PGN text is empty.");
  }

  const parsedGame = new Chess();
  parsedGame.loadPgn(trimmedPgn);

  const historyMoves = parsedGame.history();
  if (historyMoves.length === 0) {
    throw new Error("No valid chess moves were found in the PGN.");
  }

  const header = parsedGame.header();
  const initialFen = header.FEN?.trim();
  const replayGame = initialFen ? new Chess(initialFen) : new Chess();
  const fenHistory = [replayGame.fen()];
  const sanMoves: string[] = [];

  for (const move of historyMoves) {
    const res = replayGame.move(move);
    fenHistory.push(replayGame.fen());
    sanMoves.push(res.san);
  }

  const whiteName = header.White?.trim() || "White";
  const blackName = header.Black?.trim() || "Black";
  const externalUrl = options.externalUrl || header.Link || undefined;
  const chessComGameId = extractChessComGameId(externalUrl);

  const focusLower = options.focusUsername?.trim().toLowerCase();
  const playerSide: "w" | "b" =
    focusLower && blackName.toLowerCase() === focusLower && whiteName.toLowerCase() !== focusLower
      ? "b"
      : "w";

  const resultTag: "1-0" | "0-1" | "1/2-1/2" =
    header.Result === "1-0" || header.Result === "0-1" || header.Result === "1/2-1/2"
      ? header.Result
      : "1/2-1/2";

  let outcome: ReplayOutcome = "draw";
  if (resultTag === "1-0") {
    outcome = playerSide === "w" ? "win" : "loss";
  } else if (resultTag === "0-1") {
    outcome = playerSide === "b" ? "win" : "loss";
  }

  const outcomeLabel =
    outcome === "win" ? "Won" : outcome === "loss" ? "Lost" : "Draw";

  const headerWhiteElo = header.WhiteElo ? Number.parseInt(header.WhiteElo, 10) : NaN;
  const headerBlackElo = header.BlackElo ? Number.parseInt(header.BlackElo, 10) : NaN;
  const whiteRating =
    options.whiteRating ?? (Number.isFinite(headerWhiteElo) ? headerWhiteElo : undefined);
  const blackRating =
    options.blackRating ?? (Number.isFinite(headerBlackElo) ? headerBlackElo : undefined);

  const source: ReplaySource =
    options.source ?? (externalUrl?.includes("chess.com") ? "chesscom" : "pgn");

  const deterministicId =
    options.id ??
    (chessComGameId
      ? `${source === "extension" ? "ext" : "chesscom"}-${chessComGameId}`
      : createReplaySessionId());

  const openingName =
    header.Opening?.trim() || parseOpeningFromEcoUrl(header.ECOUrl ?? undefined);

  const reason =
    options.reason ??
    header.Termination?.trim() ??
    (source === "extension"
      ? "Captured from Chess.com extension"
      : source === "chesscom"
        ? "Imported from Chess.com"
        : "Imported from PGN");

  const title =
    options.title ??
    `${whiteName} vs ${blackName}`;

  return {
    id: deterministicId,
    createdAt:
      options.createdAt ??
      parsePgnDateIso(
        (header.UTCDate || header.Date) ?? undefined,
        header.UTCTime ?? undefined
      ),
    finalFen: replayGame.fen(),
    fenHistory,
    sanMoves,
    moveCount: sanMoves.length,
    timeControlMinutes: parseTimeControlMinutes(header.TimeControl ?? undefined),
    playerSide,
    opponentLabel: playerSide === "w" ? blackName : whiteName,
    outcome,
    outcomeLabel,
    title,
    reason,
    resultTag,
    whiteLabel: whiteName,
    blackLabel: blackName,
    source,
    externalUrl,
    timeClass: options.timeClass,
    whiteRating,
    blackRating,
    openingName,
    pgn: trimmedPgn.slice(0, 20000),
  };
}

export function loadLocalReplayArchive(): ReplayArchiveEntry[] {
  if (typeof window === "undefined") {
    return [];
  }
  return safeParseReplayArchive(
    window.localStorage.getItem(REPLAY_ARCHIVE_STORAGE_KEY)
  );
}

export function saveLocalReplayArchive(entries: ReplayArchiveEntry[]): void {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(
    REPLAY_ARCHIVE_STORAGE_KEY,
    JSON.stringify(entries.slice(0, REPLAY_ARCHIVE_MAX_ITEMS))
  );
}

export async function syncReplayArchiveWithServer(): Promise<ReplayArchiveEntry[]> {
  const localEntries = loadLocalReplayArchive();

  try {
    const response = await fetch("/api/bot-replays", { cache: "no-store" });
    if (!response.ok) {
      return localEntries;
    }

    const data = (await response.json()) as { entries?: unknown };
    const serverEntries = safeParseReplayArchive(
      JSON.stringify(data.entries ?? [])
    );
    const merged = mergeReplayArchives(localEntries, serverEntries);
    saveLocalReplayArchive(merged);

    if (
      merged.length !== serverEntries.length ||
      JSON.stringify(merged) !== JSON.stringify(serverEntries)
    ) {
      await fetch("/api/bot-replays", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: merged }),
      }).catch(() => {});
    }

    return merged;
  } catch {
    return localEntries;
  }
}

export async function upsertReplayEntryAndSync(
  entry: ReplayArchiveEntry
): Promise<ReplayArchiveEntry[]> {
  const current = loadLocalReplayArchive();
  const next = [entry, ...current.filter((item) => item.id !== entry.id)].slice(
    0,
    REPLAY_ARCHIVE_MAX_ITEMS
  );
  saveLocalReplayArchive(next);

  try {
    const getRes = await fetch("/api/bot-replays", { cache: "no-store" });
    if (!getRes.ok) {
      return next;
    }

    const data = (await getRes.json()) as { entries?: unknown };
    const serverEntries = safeParseReplayArchive(
      JSON.stringify(data.entries ?? [])
    );
    const merged = mergeReplayArchives(next, serverEntries);
    saveLocalReplayArchive(merged);

    await fetch("/api/bot-replays", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: merged }),
    });

    return merged;
  } catch {
    return next;
  }
}

export function loadLocalChesscomUsername(): string {
  if (typeof window === "undefined") {
    return "";
  }
  return window.localStorage.getItem(CHESSCOM_USERNAME_STORAGE_KEY)?.trim() ?? "";
}

export function saveLocalChesscomUsername(username: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const trimmed = username.trim();
  if (!trimmed) {
    window.localStorage.removeItem(CHESSCOM_USERNAME_STORAGE_KEY);
  } else {
    window.localStorage.setItem(CHESSCOM_USERNAME_STORAGE_KEY, trimmed);
  }
}
