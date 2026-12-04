(() => {
  const FLOATING_BTN_ID = "chessify-floating-review-btn";
  const MODAL_BTN_ID = "chessify-modal-review-btn";
  const STYLE_ID = "chessify-extension-styles";

  let settings = {
    autoOpenOnGameEnd: false,
    showOverlayButton: true,
    chesscomUsername: "",
  };
  let lastAutoOpenedKey = "";

  function loadSettings() {
    chrome.storage.local.get(
      {
        autoOpenOnGameEnd: false,
        showOverlayButton: true,
        chesscomUsername: "",
      },
      (stored) => {
        settings = { ...settings, ...stored };
        updateFloatingWidget();
      }
    );
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.autoOpenOnGameEnd) {
      settings.autoOpenOnGameEnd = Boolean(changes.autoOpenOnGameEnd.newValue);
    }
    if (changes.showOverlayButton) {
      settings.showOverlayButton = Boolean(changes.showOverlayButton.newValue);
    }
    if (changes.chesscomUsername) {
      settings.chesscomUsername = changes.chesscomUsername.newValue || "";
    }
    updateFloatingWidget();
  });

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${FLOATING_BTN_ID} {
        position: fixed;
        right: 18px;
        bottom: 18px;
        z-index: 2147483000;
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 10px 16px;
        border-radius: 14px;
        background: #161616;
        color: #ffffff;
        border: 1px solid #2a2a2a;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
        font-family: Inter, system-ui, -apple-system, sans-serif;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        transition: transform 0.16s ease, border-color 0.16s ease, background-color 0.16s ease;
      }
      #${FLOATING_BTN_ID}:hover {
        transform: translateY(-1px);
        background: #222222;
        border-color: #4a4a4a;
      }
      #${FLOATING_BTN_ID} .chessify-badge-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #2563eb;
        box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.2);
      }
      #${FLOATING_BTN_ID}.is-finished .chessify-badge-dot {
        background: #22c55e;
        box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.22);
      }
      #${FLOATING_BTN_ID} .chessify-sub {
        font-size: 11px;
        font-weight: 600;
        color: #adadad;
      }
      #${MODAL_BTN_ID} {
        width: 100%;
        margin-top: 10px;
        padding: 11px 16px;
        border-radius: 12px;
        background: #ffffff;
        color: #161616;
        border: 1px solid #2a2a2a;
        font-family: Inter, system-ui, -apple-system, sans-serif;
        font-size: 14px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        cursor: pointer;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
        transition: background-color 0.15s ease, transform 0.15s ease;
      }
      #${MODAL_BTN_ID}:hover {
        background: #e0e0e0;
        transform: translateY(-1px);
      }
    `;
    document.head.appendChild(style);
  }

  function extractGameId() {
    const match = window.location.href.match(
      /chess\.com\/(?:game\/(?:live|daily)\/|live\/game\/)(\d+)/i
    );
    return match ? match[1] : null;
  }

  function figurineFromElement(el) {
    if (!el) return "";
    const direct = el.getAttribute("data-figurine") || el.getAttribute("data-piece");
    if (direct && /^[KQRBN]/i.test(direct)) {
      return direct.toUpperCase();
    }
    const cls = (el.className || "").toLowerCase();
    if (cls.includes("knight")) return "N";
    if (cls.includes("bishop")) return "B";
    if (cls.includes("rook")) return "R";
    if (cls.includes("queen")) return "Q";
    if (cls.includes("king")) return "K";
    return "";
  }

  function extractSanFromNode(node) {
    if (!node) return "";
    let piecePrefix = "";
    const figurineEl = node.querySelector("[data-figurine], .icon-font-chess");
    if (figurineEl) {
      piecePrefix = figurineFromElement(figurineEl);
    }

    // Clone without figurine/clock/eval nodes so text extraction stays clean
    const clone = node.cloneNode(true);
    clone
      .querySelectorAll("[data-figurine], .icon-font-chess, .move-time-component, .eval-component")
      .forEach((el) => el.remove());

    let text = (clone.textContent || "").replace(/\s+/g, "").trim();
    if (!text) return "";

    text = text.replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");

    // Avoid duplicating piece prefix if text already starts with it (e.g. "Nf3")
    if (piecePrefix && !text.startsWith(piecePrefix) && !text.startsWith("O-")) {
      text = `${piecePrefix}${text}`;
    }

    // Strip any stray move number prefix like "12." or "12..."
    text = text.replace(/^\d+\.{1,3}/, "");

    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(text)) {
      return "";
    }
    return text;
  }

  function extractMoves() {
    // 1. Modern Chess.com move list nodes with data-ply or data-node
    const plyNodes = Array.from(
      document.querySelectorAll(
        "wc-simple-move-list [data-node], wc-simple-move-list [data-ply], vertical-move-list [data-node], vertical-move-list [data-ply], .move-list-wrapper-component .node[data-node], .move-list .node"
      )
    );

    const moves = [];
    if (plyNodes.length > 0) {
      for (const node of plyNodes) {
        const san = extractSanFromNode(node);
        if (san) moves.push(san);
      }
      if (moves.length > 0) return moves;
    }

    // 2. Fallback: move-text-component spans
    const textNodes = Array.from(
      document.querySelectorAll(".move-text-component, .main-line-ply")
    );
    for (const node of textNodes) {
      const san = extractSanFromNode(node);
      if (san) moves.push(san);
    }
    return moves;
  }

  function extractPlayers() {
    const board = document.querySelector("wc-chess-board, chess-board, .board");
    const isFlipped = Boolean(board && board.classList.contains("flipped"));

    const taglines = Array.from(
      document.querySelectorAll(
        ".player-component, .board-layout-player, [data-test-element='player-tagline']"
      )
    );

    const parsePlayer = (container) => {
      if (!container) return { name: "", rating: "" };
      const nameEl = container.querySelector(
        "[data-test-element='user-tagline-username'], .user-username-component, .user-tagline-username, a.user-username-link"
      );
      const ratingEl = container.querySelector(
        "[data-test-element='user-tagline-rating'], .user-tagline-rating"
      );
      const name = (nameEl?.textContent || "").trim();
      const ratingRaw = (ratingEl?.textContent || "").replace(/[^\d]/g, "");
      return { name, rating: ratingRaw };
    };

    let top = { name: "", rating: "" };
    let bottom = { name: "", rating: "" };

    if (taglines.length >= 2) {
      top = parsePlayer(taglines[0]);
      bottom = parsePlayer(taglines[taglines.length - 1]);
    } else {
      const names = Array.from(
        document.querySelectorAll(
          "[data-test-element='user-tagline-username'], .user-username-component"
        )
      );
      if (names.length >= 2) {
        top.name = (names[0].textContent || "").trim();
        bottom.name = (names[names.length - 1].textContent || "").trim();
      }
    }

    const white = isFlipped ? top : bottom;
    const black = isFlipped ? bottom : top;

    return {
      white: white.name || "White",
      black: black.name || "Black",
      whiteRating: white.rating,
      blackRating: black.rating,
    };
  }

  function detectGameOverState() {
    const modal = document.querySelector(
      ".game-over-modal-content, [data-cy='game-over-modal'], .game-over-header-component, .board-modal-component .game-over-modal-container"
    );

    const resultEls = document.querySelectorAll(
      ".game-over-header-component, .game-over-modal-content, .game-result, .result-row, .move-list-result"
    );

    let combinedText = "";
    resultEls.forEach((el) => {
      combinedText += ` ${el.textContent || ""}`;
    });

    let result = "*";
    if (/\b1-0\b/.test(combinedText) || /white won/i.test(combinedText)) {
      result = "1-0";
    } else if (/\b0-1\b/.test(combinedText) || /black won/i.test(combinedText)) {
      result = "0-1";
    } else if (/\b1\/2-1\/2\b/.test(combinedText) || /\bdraw\b/i.test(combinedText)) {
      result = "1/2-1/2";
    }

    const isGameOver = Boolean(modal) || result !== "*";
    return { isGameOver, modal, result };
  }

  function buildPgnPayload() {
    const moves = extractMoves();
    const players = extractPlayers();
    const gameId = extractGameId();
    const { isGameOver, result } = detectGameOverState();

    const now = new Date();
    const dateTag = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(2, "0")}.${String(now.getUTCDate()).padStart(2, "0")}`;

    const headers = [
      `[Event "Chess.com Game"]`,
      `[Site "Chess.com"]`,
      `[Date "${dateTag}"]`,
      `[White "${players.white.replace(/"/g, "'")}"]`,
      `[Black "${players.black.replace(/"/g, "'")}"]`,
      `[Result "${result}"]`,
    ];
    if (players.whiteRating) headers.push(`[WhiteElo "${players.whiteRating}"]`);
    if (players.blackRating) headers.push(`[BlackElo "${players.blackRating}"]`);
    headers.push(`[Link "${window.location.href}"]`);

    const movePairs = [];
    for (let i = 0; i < moves.length; i += 2) {
      const moveNo = Math.floor(i / 2) + 1;
      const whiteMove = moves[i];
      const blackMove = moves[i + 1];
      movePairs.push(
        blackMove ? `${moveNo}. ${whiteMove} ${blackMove}` : `${moveNo}. ${whiteMove}`
      );
    }

    const pgn = `${headers.join("\n")}\n\n${movePairs.join(" ")} ${result}`.trim();

    return {
      pgn,
      url: window.location.href,
      gameId,
      white: players.white,
      black: players.black,
      result,
      moveCount: moves.length,
      isGameOver,
      focusUsername: settings.chesscomUsername || "",
    };
  }

  function triggerReview(autoOpened = false) {
    const payload = buildPgnPayload();
    if (!payload.moveCount) {
      return { ok: false, error: "No moves found on this Chess.com page yet." };
    }
    chrome.runtime.sendMessage({
      type: "CHESSIFY_OPEN_GAME_REVIEW",
      payload: { ...payload, autoOpened },
    });
    return { ok: true, payload };
  }

  function injectModalButton(modal) {
    if (!modal || document.getElementById(MODAL_BTN_ID)) return;
    const container =
      modal.querySelector(".game-over-buttons-component, .game-over-modal-buttons") ||
      modal;

    const btn = document.createElement("button");
    btn.id = MODAL_BTN_ID;
    btn.type = "button";
    btn.innerHTML = `
      <span style="display:inline-flex;width:14px;height:14px;border-radius:4px;background:#161616;align-items:center;justify-content:center;">
        <span style="width:6px;height:6px;border-radius:2px;background:#2563eb;"></span>
      </span>
      <span>Review on Chessify</span>
    `;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      triggerReview(false);
    });

    container.appendChild(btn);
  }

  function updateFloatingWidget() {
    injectStyles();
    const existing = document.getElementById(FLOATING_BTN_ID);
    const moves = extractMoves();

    if (!settings.showOverlayButton || moves.length < 2) {
      if (existing) existing.remove();
      return;
    }

    const { isGameOver, modal } = detectGameOverState();
    if (isGameOver && modal) {
      injectModalButton(modal);
    }

    const btn = existing || document.createElement("button");
    btn.id = FLOATING_BTN_ID;
    btn.type = "button";
    btn.className = isGameOver ? "is-finished" : "";
    btn.innerHTML = `
      <span class="chessify-badge-dot"></span>
      <span>${isGameOver ? "Review on Chessify" : "Chessify Review"}</span>
      <span class="chessify-sub">${Math.ceil(moves.length / 2)}m</span>
    `;

    if (!existing) {
      btn.addEventListener("click", () => triggerReview(false));
      document.body.appendChild(btn);
    }

    if (isGameOver && settings.autoOpenOnGameEnd && moves.length >= 2) {
      const gameKey = `${extractGameId() || window.location.pathname}:${moves.length}`;
      if (lastAutoOpenedKey !== gameKey) {
        lastAutoOpenedKey = gameKey;
        triggerReview(true);
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;

    if (message.type === "CHESSIFY_INSPECT_TAB") {
      sendResponse({ ok: true, payload: buildPgnPayload() });
      return true;
    }

    if (message.type === "CHESSIFY_CAPTURE_AND_REVIEW") {
      const result = triggerReview(false);
      sendResponse(result);
      return true;
    }

    return false;
  });

  loadSettings();

  let debounceTimer = null;
  const observer = new MutationObserver(() => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(updateFloatingWidget, 350);
  });

  observer.observe(document.body, { childList: true, subtree: true });
  setTimeout(updateFloatingWidget, 800);
})();
