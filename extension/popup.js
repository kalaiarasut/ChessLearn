const DEFAULT_SETTINGS = {
  chessifyBaseUrl: "http://localhost:3000",
  autoOpenOnGameEnd: false,
  showOverlayButton: true,
  chesscomUsername: "",
  theme: "dark",
};

const themeToggleBtn = document.getElementById("theme-toggle");
const themeIcon = document.getElementById("theme-icon");
const tabStatusPill = document.getElementById("tab-status-pill");
const tabMovesLabel = document.getElementById("tab-moves-label");
const tabMatchTitle = document.getElementById("tab-match-title");
const tabMatchSubtitle = document.getElementById("tab-match-subtitle");
const reviewTabBtn = document.getElementById("review-tab-btn");
const tabError = document.getElementById("tab-error");

const lastGameCard = document.getElementById("last-game-card");
const lastGameTitle = document.getElementById("last-game-title");
const lastGameTime = document.getElementById("last-game-time");

const baseUrlInput = document.getElementById("base-url-input");
const usernameInput = document.getElementById("username-input");
const showOverlayToggle = document.getElementById("show-overlay-toggle");
const autoOpenToggle = document.getElementById("auto-open-toggle");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const openHubBtn = document.getElementById("open-hub-btn");
const saveStatus = document.getElementById("save-status");

let activeTabId = null;

function applyTheme(theme) {
  const isLight = theme === "light";
  document.body.classList.toggle("light", isLight);
  document.body.classList.toggle("dark", !isLight);
  themeIcon.textContent = isLight ? "☾" : "☀";
}

function showTabError(msg) {
  if (!msg) {
    tabError.classList.add("hidden");
    tabError.textContent = "";
    return;
  }
  tabError.textContent = msg;
  tabError.classList.remove("hidden");
}

async function initPopup() {
  const stored = await chrome.storage.local.get({
    ...DEFAULT_SETTINGS,
    lastCapturedGame: null,
  });

  applyTheme(stored.theme);
  baseUrlInput.value = stored.chessifyBaseUrl;
  usernameInput.value = stored.chesscomUsername || "";
  showOverlayToggle.checked = Boolean(stored.showOverlayButton);
  autoOpenToggle.checked = Boolean(stored.autoOpenOnGameEnd);

  if (stored.lastCapturedGame) {
    lastGameCard.classList.remove("hidden");
    lastGameTitle.textContent = `${stored.lastCapturedGame.white} vs ${stored.lastCapturedGame.black} (${stored.lastCapturedGame.result})`;
    lastGameTime.textContent = stored.lastCapturedGame.capturedAt
      ? new Date(stored.lastCapturedGame.capturedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;

  if (!tab?.url || !/^https:\/\/www\.chess\.com\//i.test(tab.url)) {
    tabStatusPill.textContent = "Not on Chess.com";
    tabMatchTitle.textContent = "Open a Chess.com game tab";
    tabMatchSubtitle.textContent =
      "Visit a game on chess.com or open the Review Hub to import by username.";
    reviewTabBtn.disabled = true;
    return;
  }

  chrome.tabs.sendMessage(
    tab.id,
    { type: "CHESSIFY_INSPECT_TAB" },
    (response) => {
      if (chrome.runtime.lastError || !response?.ok) {
        tabStatusPill.textContent = "Chess.com Tab";
        tabMatchTitle.textContent = "Navigate into a game";
        tabMatchSubtitle.textContent =
          "Open a live, daily, or bot game on Chess.com (refresh tab if just installed).";
        reviewTabBtn.disabled = true;
        return;
      }

      const payload = response.payload;
      if (!payload?.moveCount) {
        tabStatusPill.textContent = "Waiting for moves";
        tabMatchTitle.textContent = `${payload.white} vs ${payload.black}`;
        tabMatchSubtitle.textContent =
          "Play at least 1 move on Chess.com to capture this game.";
        reviewTabBtn.disabled = true;
        return;
      }

      tabStatusPill.textContent = payload.isGameOver ? "Game Finished" : "Game Detected";
      tabStatusPill.classList.add("ready");
      tabMovesLabel.textContent = `${Math.ceil(payload.moveCount / 2)} moves`;
      tabMatchTitle.textContent = `${payload.white} vs ${payload.black}`;
      tabMatchSubtitle.textContent = payload.isGameOver
        ? `Result: ${payload.result} — ready for Stockfish 18 review.`
        : "Game is in progress — you can still snapshot and review the moves played so far.";
      reviewTabBtn.disabled = false;
    }
  );
}

themeToggleBtn.addEventListener("click", async () => {
  const nextTheme = document.body.classList.contains("light") ? "dark" : "light";
  applyTheme(nextTheme);
  await chrome.storage.local.set({ theme: nextTheme });
});

reviewTabBtn.addEventListener("click", () => {
  if (!activeTabId) return;
  showTabError("");
  reviewTabBtn.disabled = true;
  reviewTabBtn.textContent = "Opening Chessify…";

  chrome.tabs.sendMessage(
    activeTabId,
    { type: "CHESSIFY_CAPTURE_AND_REVIEW" },
    (response) => {
      if (chrome.runtime.lastError || !response?.ok) {
        reviewTabBtn.disabled = false;
        reviewTabBtn.textContent = "Review Current Game";
        showTabError(
          response?.error ||
            "Could not capture moves from this tab. Try refreshing the Chess.com page."
        );
        return;
      }
      window.close();
    }
  );
});

saveSettingsBtn.addEventListener("click", async () => {
  const rawUrl = baseUrlInput.value.trim().replace(/\/+$/, "");
  const validUrl = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : DEFAULT_SETTINGS.chessifyBaseUrl;
  baseUrlInput.value = validUrl;

  await chrome.storage.local.set({
    chessifyBaseUrl: validUrl,
    chesscomUsername: usernameInput.value.trim(),
    showOverlayButton: showOverlayToggle.checked,
    autoOpenOnGameEnd: autoOpenToggle.checked,
  });

  saveStatus.textContent = "Settings saved.";
  setTimeout(() => {
    saveStatus.textContent = "";
  }, 2000);
});

openHubBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "CHESSIFY_OPEN_HUB" }, () => {
    window.close();
  });
});

initPopup();
