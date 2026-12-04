"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Cloud,
  ExternalLink,
  FileText,
  HardDrive,
  History,
  Link2,
  LoaderCircle,
  Plug,
  RefreshCw,
  Rocket,
  Search,
  Sparkles,
  Upload,
  Zap,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  loadLocalChesscomUsername,
  loadLocalReplayArchive,
  parsePgnToReplayEntry,
  saveLocalChesscomUsername,
  syncReplayArchiveWithServer,
  upsertReplayEntryAndSync,
  type ReplayArchiveEntry,
} from "@/lib/replay-archive";

type ChessComGameItem = {
  id: string;
  url: string;
  pgn: string;
  endTime: number;
  timeControl: string;
  timeClass: string;
  rated: boolean;
  rules: string;
  openingName: string | null;
  white: {
    username: string;
    rating: number | null;
    result: string;
  };
  black: {
    username: string;
    rating: number | null;
    result: string;
  };
};

type ChessComProfile = {
  username: string;
  avatar: string | null;
  title: string | null;
};

type GameImportPanelProps = {
  variant?: "hub" | "modal";
  onImported?: (entry: ReplayArchiveEntry) => void;
  onClose?: () => void;
};

function formatRelativeTime(epochSeconds: number): string {
  if (!epochSeconds) return "Recently";
  const diffMs = Date.now() - epochSeconds * 1000;
  const diffMins = Math.max(1, Math.floor(diffMs / 60000));
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(epochSeconds * 1000).toLocaleDateString();
}

function formatArchiveDate(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return "Recently";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatTimeControlLabel(timeControl: string): string {
  if (!timeControl) return "";
  if (timeControl.includes("/")) {
    const days = Math.round(Number(timeControl.split("/")[1] || 0) / 86400);
    return days > 0 ? `${days}d` : "Daily";
  }
  const [baseStr, incStr] = timeControl.split("+");
  const baseSecs = Number(baseStr);
  if (!Number.isFinite(baseSecs) || baseSecs <= 0) return timeControl;
  const mins = baseSecs >= 60 ? `${Math.round(baseSecs / 60)}` : `0:${baseSecs}`;
  return incStr && Number(incStr) > 0 ? `${mins}+${incStr}` : `${mins} min`;
}

function TimeClassIcon({ timeClass }: { timeClass: string }) {
  if (timeClass === "bullet") return <Rocket className="h-3.5 w-3.5" />;
  if (timeClass === "blitz") return <Zap className="h-3.5 w-3.5" />;
  if (timeClass === "daily") return <Calendar className="h-3.5 w-3.5" />;
  return <Clock className="h-3.5 w-3.5" />;
}

function getPlayerOutcomeForGame(
  game: ChessComGameItem,
  focusUsername: string
): { label: "Win" | "Loss" | "Draw"; tone: "win" | "loss" | "draw" } {
  const lower = focusUsername.trim().toLowerCase();
  const isWhite = game.white.username.toLowerCase() === lower;
  const isBlack = game.black.username.toLowerCase() === lower;
  const result = isBlack && !isWhite ? game.black.result : game.white.result;

  if (result === "win") {
    return { label: "Win", tone: "win" };
  }
  if (
    result === "agreed" ||
    result === "repetition" ||
    result === "stalemate" ||
    result === "insufficient" ||
    result === "50move" ||
    result === "timevsinsufficient"
  ) {
    return { label: "Draw", tone: "draw" };
  }
  return { label: "Loss", tone: "loss" };
}

function SourceBadge({ source }: { source?: ReplayArchiveEntry["source"] }) {
  const label =
    source === "extension"
      ? "Extension"
      : source === "chesscom"
        ? "Chess.com"
        : source === "pgn"
          ? "PGN"
          : "Bot Game";

  return (
    <span className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
      {label}
    </span>
  );
}

export default function GameImportPanel({
  variant = "hub",
  onImported,
  onClose,
}: GameImportPanelProps) {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<"chesscom" | "pgn">("chesscom");
  const [usernameInput, setUsernameInput] = useState("");
  const [savedUsername, setSavedUsername] = useState("");
  const [gameUrlInput, setGameUrlInput] = useState("");
  const [showUrlField, setShowUrlField] = useState(false);

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [syncBadge, setSyncBadge] = useState<"local" | "synced">("local");

  const [loadingGames, setLoadingGames] = useState(false);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [games, setGames] = useState<ChessComGameItem[]>([]);
  const [matchedGame, setMatchedGame] = useState<ChessComGameItem | null>(null);

  const [pgnText, setPgnText] = useState("");
  const [pgnError, setPgnError] = useState<string | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);

  const [recentReplays, setRecentReplays] = useState<ReplayArchiveEntry[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(true);

  const persistUsername = useCallback(
    async (username: string) => {
      const trimmed = username.trim();
      saveLocalChesscomUsername(trimmed);
      setSavedUsername(trimmed);

      if (!isAuthenticated) {
        setSyncBadge("local");
        return;
      }

      try {
        const res = await fetch("/api/chesscom/account", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: trimmed }),
        });
        setSyncBadge(res.ok ? "synced" : "local");
      } catch {
        setSyncBadge("local");
      }
    },
    [isAuthenticated]
  );

  const fetchChessComGames = useCallback(
    async (
      usernameToFetch: string,
      options: { gameUrl?: string; persist?: boolean } = {}
    ) => {
      const trimmed = usernameToFetch.trim();
      if (!trimmed) {
        setGamesError("Enter a Chess.com username to fetch games.");
        return;
      }

      setLoadingGames(true);
      setGamesError(null);

      try {
        const params = new URLSearchParams({
          username: trimmed,
          limit: variant === "modal" ? "8" : "15",
        });
        if (options.gameUrl?.trim()) {
          params.set("gameUrl", options.gameUrl.trim());
        }

        const response = await fetch(`/api/chesscom/games?${params.toString()}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          error?: string;
          username?: string;
          profile?: ChessComProfile | null;
          games?: ChessComGameItem[];
          matchedGame?: ChessComGameItem | null;
        };

        if (!response.ok) {
          throw new Error(payload.error || "Unable to fetch Chess.com games.");
        }

        const resolvedUsername = payload.username || trimmed;
        setProfile(payload.profile ?? null);
        setGames(payload.games ?? []);
        setMatchedGame(payload.matchedGame ?? null);

        if (options.persist !== false) {
          await persistUsername(resolvedUsername);
        }
      } catch (error) {
        setGamesError(
          error instanceof Error
            ? error.message
            : "Failed to load games from Chess.com."
        );
      } finally {
        setLoadingGames(false);
      }
    },
    [persistUsername, variant]
  );

  useEffect(() => {
    let cancelled = false;

    async function hydrateState() {
      const localUser = loadLocalChesscomUsername();
      const localArchive = loadLocalReplayArchive();
      if (!cancelled) {
        if (localUser) {
          setUsernameInput(localUser);
          setSavedUsername(localUser);
        }
        setRecentReplays(localArchive);
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (cancelled) return;

      const authed = Boolean(session?.user);
      setIsAuthenticated(authed);

      let resolvedUser = localUser;

      if (authed) {
        try {
          const accountRes = await fetch("/api/chesscom/account", {
            cache: "no-store",
          });
          if (accountRes.ok) {
            const accountData = (await accountRes.json()) as {
              username?: string | null;
            };
            const serverUser = accountData.username?.trim() ?? "";

            if (serverUser && !localUser) {
              resolvedUser = serverUser;
              saveLocalChesscomUsername(serverUser);
              if (!cancelled) {
                setUsernameInput(serverUser);
                setSavedUsername(serverUser);
              }
            } else if (localUser && !serverUser) {
              await fetch("/api/chesscom/account", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: localUser }),
              }).catch(() => {});
            }

            if (!cancelled && (serverUser || localUser)) {
              setSyncBadge("synced");
            }
          }
        } catch {
          // Keep local username fallback.
        }
      }

      const mergedArchive = await syncReplayArchiveWithServer();
      if (!cancelled) {
        setRecentReplays(mergedArchive);
        setLoadingArchive(false);
      }

      if (resolvedUser && !cancelled) {
        void fetchChessComGames(resolvedUser, { persist: false });
      }
    }

    void hydrateState();

    return () => {
      cancelled = true;
    };
  }, [fetchChessComGames, supabase]);

  const handleReviewEntry = useCallback(
    async (entry: ReplayArchiveEntry, importKey: string) => {
      setImportingId(importKey);
      try {
        const updatedArchive = await upsertReplayEntryAndSync(entry);
        setRecentReplays(updatedArchive);
        if (onImported) {
          onImported(entry);
          return;
        }
        router.push(`/analysis?id=${encodeURIComponent(entry.id)}`);
      } finally {
        setImportingId(null);
      }
    },
    [onImported, router]
  );

  const handleReviewChessComGame = useCallback(
    async (game: ChessComGameItem) => {
      setGamesError(null);
      try {
        const focusName = savedUsername || usernameInput.trim() || game.white.username;
        const entry = parsePgnToReplayEntry(game.pgn, {
          source: "chesscom",
          focusUsername: focusName,
          externalUrl: game.url,
          timeClass: game.timeClass,
          whiteRating: game.white.rating ?? undefined,
          blackRating: game.black.rating ?? undefined,
          createdAt: game.endTime
            ? new Date(game.endTime * 1000).toISOString()
            : undefined,
        });
        await handleReviewEntry(entry, game.id);
      } catch (error) {
        setGamesError(
          error instanceof Error
            ? error.message
            : "This game's moves could not be parsed for standard review."
        );
      }
    },
    [handleReviewEntry, savedUsername, usernameInput]
  );

  const handleImportRawPgn = useCallback(
    async (raw: string) => {
      setPgnError(null);
      try {
        const entry = parsePgnToReplayEntry(raw, {
          source: "pgn",
          focusUsername: savedUsername || undefined,
        });
        await handleReviewEntry(entry, "pgn-import");
      } catch (error) {
        setPgnError(
          error instanceof Error ? error.message : "Failed to parse PGN."
        );
      }
    },
    [handleReviewEntry, savedUsername]
  );

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = evt.target?.result;
      if (typeof content === "string" && content.trim()) {
        setPgnText(content);
        void handleImportRawPgn(content);
      }
    };
    reader.readAsText(file);
  };

  const handleSubmitLookup = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchChessComGames(usernameInput, {
      gameUrl: showUrlField ? gameUrlInput : undefined,
      persist: true,
    });
  };

  const displayedGames = useMemo(() => {
    if (!matchedGame) return games;
    return [matchedGame, ...games.filter((g) => g.id !== matchedGame.id)];
  }, [games, matchedGame]);

  const isModal = variant === "modal";

  return (
    <div className={isModal ? "flex flex-col gap-4" : "w-full max-w-6xl mx-auto px-4 sm:px-6 pt-28 pb-16"}>
      {!isModal && (
        <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--text-secondary)]">
              <Sparkles className="h-3.5 w-3.5 text-[var(--brand)]" />
              Client-Side Stockfish 18 Game Review
            </div>
            <h1 className="font-serif text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text-primary)]">
              Game Review Hub
            </h1>
            <p className="mt-2 max-w-2xl text-sm sm:text-base text-[var(--text-secondary)]">
              Pull your recent games straight from Chess.com, capture games in one click with the browser extension, or paste any PGN.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start md:self-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
            {isAuthenticated ? (
              <>
                <Cloud className="h-4 w-4 text-[var(--brand)]" />
                <span>Saved locally + synced to your account</span>
              </>
            ) : (
              <>
                <HardDrive className="h-4 w-4 text-[var(--text-muted)]" />
                <span>Saved locally (sign in to sync across devices)</span>
              </>
            )}
          </div>
        </div>
      )}

      <div className={isModal ? "flex flex-col gap-4" : "grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"}>
        {/* Main Importer Card */}
        <div
          className={`${
            isModal ? "w-full" : "lg:col-span-7"
          } rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[var(--card-from)] to-[var(--card-to)] p-5 sm:p-6 shadow-[var(--shadow-card)]`}
        >
          {/* Tab Switcher */}
          <div className="mb-5 flex items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--bg-alt)] p-1">
              <button
                type="button"
                onClick={() => setActiveTab("chesscom")}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all ${
                  activeTab === "chesscom"
                    ? "bg-[var(--cta-bg)] text-[var(--cta-text)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Search className="h-3.5 w-3.5" />
                Chess.com
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("pgn")}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-all ${
                  activeTab === "pgn"
                    ? "bg-[var(--cta-bg)] text-[var(--cta-text)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Paste / Upload PGN
              </button>
            </div>

            {savedUsername && activeTab === "chesscom" && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                {syncBadge === "synced" ? "Username synced" : "Remembered locally"}
              </span>
            )}
          </div>

          {activeTab === "chesscom" ? (
            <div className="flex flex-col gap-4">
              <form onSubmit={handleSubmitLookup} className="flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={usernameInput}
                      onChange={(e) => setUsernameInput(e.target.value)}
                      placeholder="Chess.com username (e.g. Hikaru)"
                      className="w-full rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] py-2.5 pl-10 pr-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:outline-none transition-colors"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loadingGames || !usernameInput.trim()}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--cta-bg)] px-5 py-2.5 text-sm font-bold text-[var(--cta-text)] transition-colors hover:bg-[var(--cta-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loadingGames ? (
                      <>
                        <LoaderCircle className="h-4 w-4 animate-spin" />
                        Loading
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-4 w-4" />
                        Load Games
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setShowUrlField((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {showUrlField ? "Hide game URL filter" : "Match a specific Chess.com game URL"}
                  </button>

                  {games.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleReviewChessComGame(games[0])}
                      disabled={importingId !== null}
                      className="inline-flex items-center gap-1 font-semibold text-[var(--brand)] hover:underline disabled:opacity-50"
                    >
                      Review latest game
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {showUrlField && (
                  <input
                    type="url"
                    value={gameUrlInput}
                    onChange={(e) => setGameUrlInput(e.target.value)}
                    placeholder="https://www.chess.com/game/live/123456789"
                    className="w-full rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] px-3.5 py-2 text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:outline-none transition-colors"
                  />
                )}
              </form>

              {gamesError && (
                <div className="rounded-xl border border-[var(--error-border)] bg-[var(--error-bg)] px-3.5 py-2.5 text-xs sm:text-sm text-[var(--error-text)]">
                  {gamesError}
                </div>
              )}

              {/* Player Banner + Games List */}
              {profile && games.length > 0 && (
                <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    {profile.avatar ? (
                      <img
                        src={profile.avatar}
                        alt={profile.username}
                        className="h-9 w-9 rounded-lg border border-[var(--border)] object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs font-bold text-[var(--text-primary)]">
                        {profile.username.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {profile.title && (
                          <span className="rounded bg-[var(--brand-muted)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--brand)]">
                            {profile.title}
                          </span>
                        )}
                        <span className="truncate text-sm font-bold text-[var(--text-primary)]">
                          {profile.username}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Showing {displayedGames.length} recent games
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleReviewChessComGame(displayedGames[0])}
                    disabled={importingId !== null}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand)] px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
                  >
                    {importingId === displayedGames[0].id ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    Review Latest
                  </button>
                </div>
              )}

              {loadingGames && games.length === 0 ? (
                <div className="flex flex-col gap-2.5">
                  {[0, 1, 2, 3].map((row) => (
                    <div
                      key={row}
                      className="h-16 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]"
                    />
                  ))}
                </div>
              ) : displayedGames.length > 0 ? (
                <div
                  className={`flex flex-col gap-2 overflow-y-auto custom-scrollbar pr-1 ${
                    isModal ? "max-h-64" : "max-h-[430px]"
                  }`}
                >
                  {displayedGames.map((game) => {
                    const outcome = getPlayerOutcomeForGame(
                      game,
                      savedUsername || usernameInput
                    );
                    const isMatched = matchedGame?.id === game.id;
                    const isStandard = game.rules === "chess";

                    return (
                      <div
                        key={game.id}
                        className={`group flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                          isMatched
                            ? "border-[var(--brand)] bg-[var(--brand-muted)]"
                            : "border-[var(--border)] bg-[var(--surface-alt)] hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold capitalize text-[var(--text-secondary)]">
                              <TimeClassIcon timeClass={game.timeClass} />
                              {formatTimeControlLabel(game.timeControl) || game.timeClass}
                            </span>

                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                                outcome.tone === "win"
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : outcome.tone === "loss"
                                    ? "bg-rose-500/15 text-rose-400"
                                    : "bg-[var(--surface)] text-[var(--text-secondary)]"
                              }`}
                            >
                              {outcome.label}
                            </span>

                            {!isStandard && (
                              <span className="rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                                {game.rules}
                              </span>
                            )}

                            <span className="text-[11px] text-[var(--text-muted)]">
                              {formatRelativeTime(game.endTime)}
                            </span>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                            <span className="truncate">
                              {game.white.username}
                              {game.white.rating ? ` (${game.white.rating})` : ""}
                            </span>
                            <span className="text-[var(--text-muted)] font-normal">vs</span>
                            <span className="truncate">
                              {game.black.username}
                              {game.black.rating ? ` (${game.black.rating})` : ""}
                            </span>
                          </div>

                          {game.openingName && (
                            <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                              {game.openingName}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={game.url}
                            target="_blank"
                            rel="noreferrer"
                            title="Open on Chess.com"
                            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-[var(--text-muted)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] transition-colors"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => void handleReviewChessComGame(game)}
                            disabled={importingId !== null}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cta-bg)] px-3.5 py-2 text-xs font-bold text-[var(--cta-text)] transition-colors hover:bg-[var(--cta-hover)] disabled:opacity-50"
                          >
                            {importingId === game.id ? (
                              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              "Review"
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-alt)] px-4 py-8 text-center">
                  <p className="text-sm font-medium text-[var(--text-secondary)]">
                    Enter your Chess.com username above to load your recent games.
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    We remember your username locally and sync it with Supabase when signed in.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Upload .pgn file
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="file"
                    accept=".pgn,text/plain"
                    ref={fileInputRef}
                    onChange={handleFileUpload}
                    className="w-full text-sm text-[var(--text-secondary)] file:mr-4 file:rounded-lg file:border file:border-[var(--border)] file:bg-[var(--surface-alt)] file:px-4 file:py-2 file:text-xs file:font-semibold file:text-[var(--text-primary)] hover:file:bg-[var(--surface-hover)] cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-[var(--divider)]" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  or paste PGN
                </span>
                <div className="h-px flex-1 bg-[var(--divider)]" />
              </div>

              <textarea
                value={pgnText}
                onChange={(e) => setPgnText(e.target.value)}
                placeholder='[Event "Live Chess"]&#10;[White "Player1"]&#10;[Black "Player2"]&#10;1. e4 e5 2. Nf3 Nc6 ...'
                className="h-40 w-full resize-none rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] p-3.5 font-mono text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--brand)] focus:outline-none transition-colors"
              />

              {pgnError && (
                <div className="rounded-xl border border-[var(--error-border)] bg-[var(--error-bg)] px-3.5 py-2.5 text-xs sm:text-sm text-[var(--error-text)]">
                  {pgnError}
                </div>
              )}

              <div className="flex justify-end gap-3">
                {onClose && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-alt)] transition-colors"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleImportRawPgn(pgnText)}
                  disabled={!pgnText.trim() || importingId !== null}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--cta-bg)] px-5 py-2.5 text-sm font-bold text-[var(--cta-text)] transition-colors hover:bg-[var(--cta-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {importingId === "pgn-import" ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Analyze PGN
                </button>
              </div>
            </div>
          )}

          {isModal && onClose && activeTab === "chesscom" && (
            <div className="mt-4 flex justify-end border-t border-[var(--border)] pt-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs sm:text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-alt)] transition-colors"
              >
                Close
              </button>
            </div>
          )}
        </div>

        {/* Right Column (Hub Only): Saved Reviews + Browser Extension Card */}
        {!isModal && (
          <div className="lg:col-span-5 flex flex-col gap-6">
            {/* Extension Integration Card */}
            <div className="rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[var(--card-from)] to-[var(--card-to)] p-5 shadow-[var(--shadow-card)]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--brand-muted)] text-[var(--brand)]">
                    <Plug className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-[var(--text-primary)]">
                      Chess.com 1-Click Extension
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Capture any finished Chess.com game straight from your tab
                    </p>
                  </div>
                </div>
              </div>

              <ol className="mt-4 space-y-2 text-xs text-[var(--text-secondary)]">
                <li className="flex gap-2">
                  <span className="font-bold text-[var(--text-primary)]">1.</span>
                  <span>
                    Open <code className="rounded bg-[var(--surface-alt)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]">chrome://extensions</code> and enable <strong>Developer mode</strong>.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[var(--text-primary)]">2.</span>
                  <span>
                    Click <strong>Load unpacked</strong> and select the <code className="rounded bg-[var(--surface-alt)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]">extension/</code> folder in this project.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-bold text-[var(--text-primary)]">3.</span>
                  <span>
                    Finish any game on Chess.com and click <strong>Review on Chessify</strong> in the game-over banner or extension popup.
                  </span>
                </li>
              </ol>
            </div>

            {/* Saved / Recent Reviews Card */}
            <div className="rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[var(--card-from)] to-[var(--card-to)] p-5 shadow-[var(--shadow-card)]">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-[var(--text-secondary)]" />
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    Saved Game Reviews
                  </h2>
                </div>
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  {recentReplays.length} saved
                </span>
              </div>

              {loadingArchive && recentReplays.length === 0 ? (
                <div className="space-y-2.5">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-14 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]"
                    />
                  ))}
                </div>
              ) : recentReplays.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-alt)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                  No saved reviews yet. Import a Chess.com game, paste a PGN, or play against the computer to see your archive here.
                </div>
              ) : (
                <div className="flex max-h-[340px] flex-col gap-2 overflow-y-auto custom-scrollbar pr-1">
                  {recentReplays.slice(0, 15).map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() =>
                        router.push(`/analysis?id=${encodeURIComponent(entry.id)}`)
                      }
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--surface-hover)]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <SourceBadge source={entry.source} />
                          <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                            {entry.resultTag} · {Math.ceil(entry.moveCount / 2)} moves
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            · {formatArchiveDate(entry.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                          {entry.whiteLabel} vs {entry.blackLabel}
                        </p>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
