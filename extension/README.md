# Chessify — Chess.com Game Review Extension

Captures games played on Chess.com (PvP, daily, or bot games) and opens them directly in Chessify's Stockfish 18 Game Review.

## Install Locally (Chrome / Edge / Brave)

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select this `extension/` folder
4. Open the extension popup to configure your **Chessify Website URL** (defaults to `http://localhost:3000`) and optional **Chess.com username**

## How It Works

- On any `chess.com/game/*`, `chess.com/play/*`, or `chess.com/analysis*` page, `chesscom-content.js` watches for moves and the game-over modal and injects a **Review on Chessify** button.
- Clicking it (or enabling **Auto-open when game ends** in the popup) sends the captured PGN to `background.js`, enriches it via Chess.com's Public API when already indexed, and opens `/analysis#pgn=...` on your Chessify site.
- Chessify's `/analysis` page decodes the PGN, saves it to **localStorage** and **Supabase** (when signed in), and runs client-side Stockfish 18 Game Review.
