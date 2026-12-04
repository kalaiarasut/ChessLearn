import { NextResponse } from "next/server";

const CHESSCOM_USER_AGENT = "Chessify/1.0 (https://chessify.app; support@chessify.app)";
const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{2,32}$/;

type ChessComApiSide = {
  username?: string;
  rating?: number;
  result?: string;
};

type ChessComApiGame = {
  url?: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  rated?: boolean;
  time_class?: string;
  rules?: string;
  eco?: string;
  white?: ChessComApiSide;
  black?: ChessComApiSide;
};

type ChessComProfileResponse = {
  username?: string;
  avatar?: string;
  title?: string;
  name?: string;
  url?: string;
};

export type ChessComGameItem = {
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

function extractGameIdFromInput(input?: string | null): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^\d{5,}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/chess\.com\/(?:game\/(?:live|daily)\/|live\/game\/)(\d+)/i);
  return match?.[1] ?? null;
}

function parseOpeningName(ecoUrl?: string): string | null {
  if (!ecoUrl) return null;
  try {
    const parsed = new URL(ecoUrl);
    const slug = parsed.pathname.split("/").filter(Boolean).pop();
    if (!slug) return null;
    return decodeURIComponent(slug).replace(/[-_]+/g, " ");
  } catch {
    return null;
  }
}

async function fetchChessComJson<T>(url: string): Promise<{ status: number; data: T | null }> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": CHESSCOM_USER_AGENT,
      Accept: "application/json",
    },
    cache: "no-store",
  });

  if (!response.ok) {
    return { status: response.status, data: null };
  }

  const data = (await response.json()) as T;
  return { status: response.status, data };
}

function normalizeChessComGame(game: ChessComApiGame): ChessComGameItem | null {
  if (!game.pgn || !game.url) {
    return null;
  }

  const id = extractGameIdFromInput(game.url) ?? game.url;
  return {
    id,
    url: game.url,
    pgn: game.pgn,
    endTime: typeof game.end_time === "number" ? game.end_time : 0,
    timeControl: game.time_control ?? "",
    timeClass: game.time_class ?? "rapid",
    rated: Boolean(game.rated),
    rules: game.rules ?? "chess",
    openingName: parseOpeningName(game.eco),
    white: {
      username: game.white?.username ?? "White",
      rating: typeof game.white?.rating === "number" ? game.white.rating : null,
      result: game.white?.result ?? "",
    },
    black: {
      username: game.black?.username ?? "Black",
      rating: typeof game.black?.rating === "number" ? game.black.rating : null,
      result: game.black?.result ?? "",
    },
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawUsername = searchParams.get("username")?.trim() ?? "";
  const rawGameUrl = searchParams.get("gameUrl")?.trim() ?? "";
  const limitParam = Number.parseInt(searchParams.get("limit") ?? "20", 10);
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(40, limitParam)) : 20;

  if (!USERNAME_PATTERN.test(rawUsername)) {
    return NextResponse.json(
      { error: "Enter a valid Chess.com username (2-32 letters, numbers, _ or -)." },
      { status: 400 }
    );
  }

  const normalizedUsername = rawUsername.toLowerCase();
  const targetGameId = extractGameIdFromInput(rawGameUrl);

  if (rawGameUrl && !targetGameId) {
    return NextResponse.json(
      { error: "Could not find a Chess.com game ID in that URL. Expected e.g. chess.com/game/live/123456789." },
      { status: 400 }
    );
  }

  try {
    const [archivesRes, profileRes] = await Promise.all([
      fetchChessComJson<{ archives?: string[] }>(
        `https://api.chess.com/pub/player/${encodeURIComponent(normalizedUsername)}/games/archives`
      ),
      fetchChessComJson<ChessComProfileResponse>(
        `https://api.chess.com/pub/player/${encodeURIComponent(normalizedUsername)}`
      ),
    ]);

    if (archivesRes.status === 404) {
      return NextResponse.json(
        { error: `Chess.com player "${rawUsername}" was not found.` },
        { status: 404 }
      );
    }

    if (archivesRes.status === 429) {
      return NextResponse.json(
        { error: "Chess.com API rate limit reached. Please wait a few seconds and try again." },
        { status: 429 }
      );
    }

    if (!archivesRes.data) {
      return NextResponse.json(
        { error: `Chess.com returned status ${archivesRes.status}.` },
        { status: 502 }
      );
    }

    const archiveUrls = Array.isArray(archivesRes.data.archives)
      ? [...archivesRes.data.archives].reverse()
      : [];

    if (archiveUrls.length === 0) {
      return NextResponse.json({
        username: profileRes.data?.username ?? rawUsername,
        profile: profileRes.data
          ? {
              username: profileRes.data.username ?? rawUsername,
              avatar: profileRes.data.avatar ?? null,
              title: profileRes.data.title ?? null,
            }
          : null,
        games: [],
        matchedGame: null,
      });
    }

    const maxArchivesToScan = targetGameId ? 6 : 2;
    const collected: ChessComGameItem[] = [];
    let matchedGame: ChessComGameItem | null = null;

    for (const archiveUrl of archiveUrls.slice(0, maxArchivesToScan)) {
      const monthRes = await fetchChessComJson<{ games?: ChessComApiGame[] }>(archiveUrl);
      if (!monthRes.data?.games) continue;

      const normalizedGames = monthRes.data.games
        .map(normalizeChessComGame)
        .filter((game): game is ChessComGameItem => game !== null)
        .sort((a, b) => b.endTime - a.endTime);

      if (targetGameId) {
        const hit = normalizedGames.find((game) => game.id === targetGameId);
        if (hit) {
          matchedGame = hit;
        }
      }

      for (const game of normalizedGames) {
        if (collected.length < limit) {
          collected.push(game);
        }
      }

      if (targetGameId && matchedGame && collected.length >= limit) {
        break;
      }
      if (!targetGameId && collected.length >= limit) {
        break;
      }
    }

    return NextResponse.json({
      username: profileRes.data?.username ?? rawUsername,
      profile: profileRes.data
        ? {
            username: profileRes.data.username ?? rawUsername,
            avatar: profileRes.data.avatar ?? null,
            title: profileRes.data.title ?? null,
          }
        : null,
      games: collected,
      matchedGame,
      targetGameId,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to contact Chess.com Public API.",
      },
      { status: 502 }
    );
  }
}
