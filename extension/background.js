const DEFAULT_SETTINGS = {
  chessifyBaseUrl: "http://localhost:3000",
  autoOpenOnGameEnd: false,
  showOverlayButton: true,
  chesscomUsername: "",
  theme: "dark",
};

function encodeBase64UrlUtf8(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function normalizeBaseUrl(rawUrl) {
  const fallback = DEFAULT_SETTINGS.chessifyBaseUrl;
  if (!rawUrl || typeof rawUrl !== "string") return fallback;
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) return fallback;
  return trimmed;
}

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    chessifyBaseUrl: normalizeBaseUrl(stored.chessifyBaseUrl),
  };
}

async function tryFetchOfficialPgn(gameId, candidateUsernames) {
  if (!gameId) return null;

  const now = new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");

  const uniqueUsers = [
    ...new Set(
      candidateUsernames
        .filter((u) => typeof u === "string" && /^[a-zA-Z0-9_-]{2,32}$/.test(u.trim()))
        .map((u) => u.trim().toLowerCase())
    ),
  ];

  for (const username of uniqueUsers.slice(0, 2)) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2200);
    try {
      const res = await fetch(
        `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${year}/${month}`,
        {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        }
      );
      clearTimeout(timeoutId);
      if (!res.ok) continue;
      const data = await res.json();
      const games = Array.isArray(data?.games) ? data.games : [];
      const match = games.find(
        (g) => typeof g?.url === "string" && g.url.includes(String(gameId)) && typeof g?.pgn === "string"
      );
      if (match?.pgn) {
        return {
          pgn: match.pgn,
          url: match.url,
          white: match.white?.username || "",
          black: match.black?.username || "",
        };
      }
    } catch {
      clearTimeout(timeoutId);
    }
  }
  return null;
}

async function openReviewTab(payload) {
  const settings = await getSettings();
  let finalPgn = payload.pgn || "";
  let finalUrl = payload.url || "";

  if (payload.gameId) {
    const official = await tryFetchOfficialPgn(payload.gameId, [
      payload.focusUsername,
      settings.chesscomUsername,
      payload.white,
      payload.black,
    ]);
    if (official?.pgn) {
      finalPgn = official.pgn;
      finalUrl = official.url || finalUrl;
    }
  }

  if (!finalPgn || !finalPgn.trim()) {
    throw new Error("No moves were captured from this game yet.");
  }

  const hashParams = new URLSearchParams({
    pgn: encodeBase64UrlUtf8(finalPgn),
    source: "extension",
  });
  if (finalUrl) {
    hashParams.set("url", finalUrl);
  }
  const focusUser = payload.focusUsername || settings.chesscomUsername;
  if (focusUser) {
    hashParams.set("user", focusUser);
  }

  const targetUrl = `${settings.chessifyBaseUrl}/analysis#${hashParams.toString()}`;

  await chrome.storage.local.set({
    lastCapturedGame: {
      white: payload.white || "White",
      black: payload.black || "Black",
      result: payload.result || "*",
      moveCount: payload.moveCount || 0,
      url: finalUrl,
      capturedAt: new Date().toISOString(),
    },
  });

  await chrome.tabs.create({ url: targetUrl });
  return { ok: true, targetUrl };
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(null);
  const next = { ...DEFAULT_SETTINGS, ...existing };
  await chrome.storage.local.set(next);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "CHESSIFY_OPEN_GAME_REVIEW") {
    openReviewTab(message.payload || {})
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({ ok: false, error: err?.message || "Failed to open review." })
      );
    return true;
  }

  if (message.type === "CHESSIFY_OPEN_HUB") {
    getSettings()
      .then((settings) =>
        chrome.tabs.create({ url: `${settings.chessifyBaseUrl}/analysis` })
      )
      .then(() => sendResponse({ ok: true }))
      .catch((err) =>
        sendResponse({ ok: false, error: err?.message || "Failed to open hub." })
      );
    return true;
  }

  return false;
});
