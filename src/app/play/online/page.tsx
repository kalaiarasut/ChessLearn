"use client";

import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from "react";
import Navbar from "@/components/ui/Navbar";
import { Chess, type Square } from "chess.js";
import { 
  Rocket, Zap, Clock, Sun, Settings, ArrowLeft, Moon, LayoutGrid, Users, Handshake, Bot, Info, ChevronDown, ChevronUp, Bomb, Swords, Flag, User, SkipBack, SkipForward, ChevronLeft, ChevronRight, MessageSquare, Palette, Gamepad2, Volume2, Monitor, Shield, Crown, RotateCcw, LineChart, Video, VideoOff, Mic, MicOff, Plus, TrendingUp
} from "lucide-react";
import themeManifest from "@/data/themeManifest.json";
import { useTheme } from "@/lib/theme-context";
import { SettingsModalLayout, BoardPiecesSettingsTab } from "@/components/settings-layout";
import PlayersTab, { fetchSocialSnapshot, readCachedSocialData, type SocialDataSnapshot } from "@/components/ui/PlayersTab";
import GamesHistory from "@/components/ui/GamesHistory";
import { Tooltip } from "@/components/ui/Tooltip";
import Link from "next/link";
import { generateChess960BackRank } from "../computer/page";
import { useSearchParams, useRouter } from "next/navigation";
import { useRealtimeMatch } from "@/hooks/useRealtimeMatch";
import { useMatchMediaRTC } from "@/hooks/useMatchMediaRTC";
import { PingIndicator } from "@/components/play/PingIndicator";
import { FaceVideoBox } from "@/components/play/FaceVideoBox";
import { BughouseArena } from "@/components/play/BughouseArena";
import { findOrCreateMatch, createFriendMatch, joinFriendMatch, syncGameState, commitOnlineMove, setChatStatus, cancelOpenMatch } from "@/app/actions/match";
import { findOrCreateBughouseMatch } from "@/app/actions/bughouse";
import {
  replayVariantGame,
  applyVariantMove,
  getVariantLegalMoves,
  getVariantLegalDropSquares,
  buildVariantPgn,
  normalizeVariantId,
  type VariantGameSnapshot,
  type DropPieceSymbol,
} from "@/lib/chess/variants";
import {
  VARIANT_SHOWCASES,
  buildVariantShowcaseFrames,
  getAtomicBlastRadiusSquares,
  type VariantShowcaseFrame,
} from "@/lib/chess/variantShowcases";
import {
  VariantPreviewTopBar,
  BughousePreviewPartnerCard,
} from "@/components/play/VariantPreviewHud";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { DEFAULT_CLIENT_PREFERENCES, loadClientPreferences, saveClientPreferences } from "@/lib/client-preferences";
import { useDisplayPreferences } from "@/lib/display-preferences-context";
import { ACHIEVEMENTS } from "@/lib/data/gamification";
import { showAchievement } from "@/components/ui/AchievementToast";
import { evaluateMoveAchievements, evaluateGameEndAchievements } from "@/lib/chess/achievement-engine";
import { toast } from "sonner";

const VARIANTS: Array<{ id: string; label: string; desc: string; disabled?: boolean; badge?: string }> = [
  { id: "chess960", label: "Chess960", desc: "Randomized back rank starting position." },
  { id: "kingOfTheHill", label: "King of the Hill", desc: "Bring your king to the center squares (d4, d5, e4, e5) to win." },
  { id: "crazyhouse", label: "Crazyhouse", desc: "Captured pieces can be dropped back onto the board." },
  { id: "bughouse", label: "Bughouse", desc: "2v2 team chess: captures pass to your partner's reserve.", badge: "2v2" },
  { id: "3check", label: "3-Check", desc: "Check the opponent's king 3 times to win." },
  { id: "atomic", label: "Atomic", desc: "Captures cause explosions that destroy surrounding pieces." },
  { id: "horde", label: "Horde", desc: "Black has a normal army, White has 36 pawns." },
  { id: "racingKings", label: "Racing Kings", desc: "Race your king to the 8th rank to win." },
  { id: "custom", label: "Custom Position / Odds", desc: "Play from a custom starting position or with material odds." },
];

const VARIANT_ICONS: Record<string, { file?: string, Icon?: any, color: string }> = {
  standard: { file: "standard.svg", color: "#a3a3a3" },
  chess960: { file: "chess960.svg", color: "#f97316" },
  bughouse: { file: "bughouse.svg", color: "#84cc16" },
  custom: { file: "custom.svg", color: "#64748b" },
  "3check": { file: "three-check.svg", color: "#14b8a6" },
  crazyhouse: { file: "crazyhouse.svg", color: "#0ea5e9" },
  kingOfTheHill: { file: "king-of-the-hill.svg", color: "#b45309" },
  atomic: { Icon: Bomb, color: "#ef4444" },
  horde: { Icon: Swords, color: "#8b5cf6" },
  racingKings: { Icon: Flag, color: "#ec4899" }
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const AVAILABLE_BOARD_THEMES = themeManifest.boardThemes;
const AVAILABLE_PIECE_THEMES = themeManifest.pieceThemes;
const BOARD_THEME_ASSETS = themeManifest.boardAssets as Record<string, string>;
const PIECE_THEME_ASSETS = themeManifest.pieceAssets as Record<string, string>;

const toSquare = (rowIndex: number, columnIndex: number) =>
  `${FILES[columnIndex]}${8 - rowIndex}` as Square;

const PieceImage = ({ src, alt, className }: { src: string; alt: string; className?: string; skeletonClassName?: string }) => {
  return (
    <div className={`relative w-full h-full flex items-center justify-center`}>
      <img
        src={src}
        alt={alt}
        draggable={false}
        className={`select-none pointer-events-none ${className || "w-full h-full scale-[1.03] object-contain drop-shadow-[0_6px_8px_rgba(0,0,0,0.55)]"}`}
      />
    </div>
  );
};

const BoardImage = ({ src, className, children }: { src: string; className?: string; children?: React.ReactNode }) => {
  return (
    <div className={`relative ${className || ""}`}>
      {/* Fallback color while image loads */}
      <div className="absolute inset-0 w-full h-full grid grid-cols-8 grid-rows-8">
        {Array.from({ length: 64 }).map((_, i) => {
          const row = Math.floor(i / 8);
          const col = i % 8;
          return (
            <div
              key={i}
              className={(row + col) % 2 === 0 ? 'bg-[#e6ca9a]' : 'bg-[#b07b46]'}
            />
          );
        })}
      </div>
      <img
        src={src}
        alt="Board Theme"
        loading="eager"
        fetchPriority="high"
        className="absolute inset-0 w-full h-full object-cover"
      />
      <div className="relative z-10 w-full h-full">
        {children}
      </div>
    </div>
  );
};

const ALL_SOUND_NAMES = [
  "move-self",
  "move-opponent",
  "capture",
  "castle",
  "promote",
  "move-check",
  "game-start",
  "game-end",
  "illegal",
  "notify",
  "premove",
  "tenseconds",
] as const;

const SlidingPiece = ({
  dxPercent,
  dyPercent,
  slideKey,
  children,
}: {
  dxPercent: number;
  dyPercent: number;
  slideKey: number;
  children: React.ReactNode;
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    el.getAnimations?.().forEach((anim) => anim.cancel());
    el.style.transform = "";
    el.style.transition = "";

    if (dxPercent === 0 && dyPercent === 0) return;

    if (typeof el.animate === "function") {
      const anim = el.animate(
        [
          { transform: `translate3d(${dxPercent}%, ${dyPercent}%, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        { duration: 190, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "none" }
      );
      return () => {
        anim.cancel();
      };
    }
  }, [dxPercent, dyPercent, slideKey]);

  return (
    <div ref={ref} className="w-full h-full will-change-transform">
      {children}
    </div>
  );
};

const getSquareCoords = (square: Square, flipped: boolean) => {
  const col = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const row = 8 - parseInt(square[1], 10);
  return {
    visRow: flipped ? 7 - row : row,
    visCol: flipped ? 7 - col : col,
  };
};

const getCastleRookSquares = (move: { flags: string; to: string }): { rookFrom?: Square; rookTo?: Square } => {
  if (move.flags.includes("k")) {
    const rank = move.to[1];
    return { rookFrom: `h${rank}` as Square, rookTo: `f${rank}` as Square };
  }
  if (move.flags.includes("q")) {
    const rank = move.to[1];
    return { rookFrom: `a${rank}` as Square, rookTo: `d${rank}` as Square };
  }
  return {};
};

const getPieceIcon = (code: string | null, pieceTheme: string) => {
  if (!code) return null;
  // Convert FEN piece symbols (e.g., 'P', 'k') to image filename format (e.g., 'wp', 'bk')
  let fileName = code;
  if (code.length === 1) {
    const isWhite = code === code.toUpperCase();
    fileName = `${isWhite ? 'w' : 'b'}${code.toLowerCase()}`;
  }
  return (
    <PieceImage
      src={`${PIECE_THEME_ASSETS[pieceTheme] ?? `/pieces/${pieceTheme}/150`}/${fileName}.png`}
      alt={code}
    />
  );
};

type TimeControlItem = {
  id: string;
  label: string;
  expandedOnly?: boolean;
};

type TimeControlCategory = {
  category: string;
  icon: React.ElementType;
  iconColor: string;
  hasInfo?: boolean;
  items: TimeControlItem[];
};

const TIME_CONTROLS: TimeControlCategory[] = [
  {
    category: "Bullet",
    icon: Rocket,
    iconColor: "text-[#D4A373] dark:text-[#E6B981]",
    items: [
      { id: "1min", label: "1 min" },
      { id: "1|1", label: "1 | 1" },
      { id: "2|1", label: "2 | 1" },
      { id: "30s", label: "30 sec", expandedOnly: true },
      { id: "20s", label: "20 sec ...", expandedOnly: true },
    ]
  },
  {
    category: "Blitz",
    icon: Zap,
    iconColor: "text-yellow-400",
    items: [
      { id: "3min", label: "3 min" },
      { id: "3|2", label: "3 | 2" },
      { id: "5min", label: "5 min" },
      { id: "5|5", label: "5 | 5", expandedOnly: true },
      { id: "5|2", label: "5 | 2", expandedOnly: true },
    ]
  },
  {
    category: "Rapid",
    icon: Clock,
    iconColor: "text-[#81B64C]",
    items: [
      { id: "10min", label: "10 min" },
      { id: "15|10", label: "15 | 10" },
      { id: "30min", label: "30 min" },
      { id: "10|5", label: "10 | 5", expandedOnly: true },
      { id: "20min", label: "20 min", expandedOnly: true },
      { id: "60min", label: "60 min", expandedOnly: true },
    ]
  },
  {
    category: "Daily",
    icon: Sun,
    iconColor: "text-yellow-500",
    hasInfo: true,
    items: [
      { id: "1d", label: "1 day" },
      { id: "3d", label: "3 days" },
      { id: "7d", label: "7 days" },
      { id: "2d", label: "2 days", expandedOnly: true },
      { id: "5d", label: "5 days", expandedOnly: true },
      { id: "14d", label: "14 days", expandedOnly: true },
    ]
  }
];

const getOpening = (pgn: string) => {
  if (!pgn) return "Starting Position";
  if (pgn.startsWith("1. e4 e5 2. Nf3 Nc6 3. Bb5")) return "Ruy Lopez";
  if (pgn.startsWith("1. e4 e5 2. Nf3 Nc6 3. Bc4")) return "Italian Game";
  if (pgn.startsWith("1. e4 e5 2. Nf3 Nc6 3. d4")) return "Scotch Game";
  if (pgn.startsWith("1. e4 c5")) return "Sicilian Defense";
  if (pgn.startsWith("1. d4 d5 2. c4")) return "Queen's Gambit";
  if (pgn.startsWith("1. d4 Nf6 2. c4 g6 3. Nc3 Bg7")) return "King's Indian Defense";
  if (pgn.startsWith("1. e4 e6")) return "French Defense";
  if (pgn.startsWith("1. e4 c6")) return "Caro-Kann Defense";
  if (pgn.startsWith("1. d4 Nf6 2. c4 e6")) return "Nimzo-Indian Defense";
  if (pgn.startsWith("1. e4")) return "King's Pawn Opening";
  if (pgn.startsWith("1. d4")) return "Queen's Pawn Opening";
  if (pgn.startsWith("1. c4")) return "English Opening";
  if (pgn.startsWith("1. Nf3")) return "Réti Opening";
  return "Custom Opening";
};

export default function PlayOnlinePage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">Loading...</div>}>
      <PlayOnlineContent />
    </React.Suspense>
  );
}

function PlayOnlineContent() {
  const { isDark, toggleTheme } = useTheme();
  const { boardTheme, pieceTheme, soundEnabled, setBoardTheme, setPieceTheme, setSoundEnabled } = useDisplayPreferences();
  const searchParams = useSearchParams();
  const router = useRouter();
  const matchId = searchParams.get("matchId");
  const bughouseId = searchParams.get("bughouseId");
  // `invite=1` is appended by GlobalInviteListener when a friend invite is accepted
  const isFriendInviteParam = searchParams.get("invite") === "1";
  
  const [userId, setUserId] = useState<string | null>(null);
  
  // Kick off social prefetch as soon as local session is available (0ms) instead of waiting for auth.getUser() RTT
  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    supabase.auth.getSession().then(({ data: { session } }: any) => {
      const sid = session?.user?.id;
      if (!sid) return;
      const cached = readCachedSocialData(sid);
      if (cached) setSocialSnapshot(cached);
      fetchSocialSnapshot(sid).then((snap) => {
        if (snap) setSocialSnapshot(snap);
      });
    });
  }, []);

  useEffect(() => {
    createSupabaseBrowserClient().auth.getUser().then(({ data }: any) => {
      if (!data.user) {
        const currentUrl = window.location.pathname + window.location.search;
        router.push(`/login?next=${encodeURIComponent(currentUrl)}`);
      } else {
        setUserId(data.user.id);
      }
    });
  }, [router]);

  const { 
    gameState, isLoading: isMatchLoading, error: matchError, sendMove, sendGameOver, sendChatStatus,
    chatMessages, sendChatMessage, myPingMs, opponentPingMs,
    drawOfferReceived, setDrawOfferReceived, sendDrawOffer, declineDrawOffer,
    rematchOfferReceived, setRematchOfferReceived, rematchAcceptedMatchId, setRematchAcceptedMatchId,
    rematchDeclined, setRematchDeclined, sendRematchOffer, sendRematchAccept, sendRematchDecline, sendRematchCancel
  } = useRealtimeMatch(matchId, userId);
  const [rematchSent, setRematchSent] = useState(false);
  const [rematchSentCountdown, setRematchSentCountdown] = useState(10);
  const [rematchOfferCountdown, setRematchOfferCountdown] = useState(10);
  const myRematchMatchIdRef = useRef<string | null>(null);
  const rematchAbortedRef = useRef(false);
  const [isSearchingNext, setIsSearchingNext] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [socialSnapshot, setSocialSnapshot] = useState<SocialDataSnapshot | null>(null);
  const [activeSelfMatchId, setActiveSelfMatchId] = useState<string | null>(null);
  const [moveTimes, setMoveTimes] = useState<number[]>([]);
  const [lastMoveTimestamp, setLastMoveTimestamp] = useState<number>(Date.now());
  const [ratingMinOffset, setRatingMinOffset] = useState<number | null>(null);
  const [ratingMaxOffset, setRatingMaxOffset] = useState<number | null>(null);
  const [colorPref, setColorPref] = useState<"random" | "white" | "black">("random");
  const [abortTimer, setAbortTimer] = useState<number | null>(null);
  const abortTriggeredRef = useRef(false);

  // Prefetch friends/social data and check if player has an active in-progress game
  useEffect(() => {
    if (!userId) return;
    const cached = readCachedSocialData(userId);
    if (cached) setSocialSnapshot(cached);
    fetchSocialSnapshot(userId).then((snap) => {
      if (snap) setSocialSnapshot(snap);
    });
  }, [userId]);

  useEffect(() => {
    if (!userId || matchId) {
      setActiveSelfMatchId(null);
      return;
    }
    const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    createSupabaseBrowserClient()
      .from("matches")
      .select("id")
      .eq("status", "in_progress")
      .gt("updated_at", cutoff)
      .or(`white_player_id.eq.${userId},black_player_id.eq.${userId}`)
      .limit(1)
      .maybeSingle()
      .then(({ data }: any) => {
        setActiveSelfMatchId(data?.id ?? null);
      });
  }, [userId, matchId]);

  // Expose live active match ID for GlobalInviteListener busy detection
  useEffect(() => {
    if (typeof window === "undefined") return;
    (window as any).__chessifyActiveMatchId =
      matchId && gameState.status === "in_progress" ? matchId : null;
    return () => {
      if (typeof window !== "undefined") {
        (window as any).__chessifyActiveMatchId = null;
      }
    };
  }, [matchId, gameState.status]);

  // Gamification state
  const [gamificationState, setGamificationState] = useState<Record<string, { current: number, max: number, unlocked: boolean }>>({});
  const gamificationIncrementsRef = useRef<Record<string, number>>({});

  useEffect(() => {
    fetch('/api/gamification/progress').then(res => res.json()).then(data => {
      if (data.progress) setGamificationState(data.progress);
    });
  }, []);

  // ── Player Profiles ──────────────────────────────────────────────────────────
  const [myProfile, setMyProfile] = useState<{ username: string; rating: number } | null>(null);
  const [opponentProfile, setOpponentProfile] = useState<{ username: string; rating: number } | null>(null);

  useEffect(() => {
    if (!userId) return;
    createSupabaseBrowserClient().from("profiles").select("username, rating").eq("id", userId).single()
      .then(({ data }: any) => {
        if (data) {
          setMyProfile({ username: data.username, rating: Math.round(data.rating) });
          if (typeof window !== "undefined") {
            (window as any).__chessifyUsername = data.username;
          }
        }
      });
  }, [userId]);

  useEffect(() => {
    const oppId = userId === gameState.whitePlayerId ? gameState.blackPlayerId : gameState.whitePlayerId;
    if (!oppId) { setOpponentProfile(null); return; }
    createSupabaseBrowserClient().from("profiles").select("username, rating").eq("id", oppId).single()
      .then(({ data }: any) => { if (data) setOpponentProfile({ username: data.username, rating: Math.round(data.rating) }); });
  }, [gameState.whitePlayerId, gameState.blackPlayerId, userId]);

  // ── Clocks ───────────────────────────────────────────────────────────────────
  const parseTimeControl = useCallback((tc: string | null): number => {
    if (!tc) return 10 * 60 * 1000;
    const minMatch = tc.match(/^(\d+)min$/);    if (minMatch) return parseInt(minMatch[1]) * 60 * 1000;
    const incMatch = tc.match(/^(\d+)\|(\d+)$/); if (incMatch) return parseInt(incMatch[1]) * 60 * 1000;
    const secMatch = tc.match(/^(\d+)s$/);       if (secMatch) return parseInt(secMatch[1]) * 1000;
    const dayMatch = tc.match(/^(\d+)d$/);       if (dayMatch) return parseInt(dayMatch[1]) * 86400 * 1000;
    return 10 * 60 * 1000;
  }, []);

  const getIncrementMs = useCallback((tc: string | null): number => {
    if (!tc) return 0;
    const incMatch = tc.match(/^(\d+)\|(\d+)$/); if (incMatch) return parseInt(incMatch[2]) * 1000;
    return 0;
  }, []);

  const [myClock, setMyClock] = useState(() => parseTimeControl(null));
  const [opponentClock, setOpponentClock] = useState(() => parseTimeControl(null));
  const myClockRef = useRef(myClock);
  const opponentClockRef = useRef(opponentClock);
  myClockRef.current = myClock;
  opponentClockRef.current = opponentClock;
  const clockInitialized = useRef(false);
  const timeoutHandledRef = useRef(false);

  useEffect(() => {
    if (!isMatchLoading && matchId && !clockInitialized.current) {
      const defaultMs = parseTimeControl(gameState.timeControl);
      const amIWhite = Boolean(userId && gameState.whitePlayerId === userId);
      const dbWhite = gameState.whiteTimeMs ?? defaultMs;
      const dbBlack = gameState.blackTimeMs ?? defaultMs;

      let wMs = dbWhite;
      let bMs = dbBlack;
      const parsedTokens = gameState.pgn
        ? gameState.pgn.replace(/\[[^\]]*\]/g, " ").trim()
        : "";
      const hasMoves = parsedTokens.length > 0 && gameState.status === "in_progress";
      if (hasMoves && gameState.lastMoveAt) {
        const elapsed = Math.max(0, Date.now() - Date.parse(gameState.lastMoveAt));
        const activeSnap = replayVariantGame({
          variant: gameState.variant,
          initialFen: gameState.initialFen,
          pgn: gameState.pgn,
        });
        if (activeSnap.turn === "w") wMs = Math.max(0, wMs - elapsed);
        else bMs = Math.max(0, bMs - elapsed);
      }

      setMyClock(amIWhite ? wMs : bMs);
      setOpponentClock(amIWhite ? bMs : wMs);
      clockInitialized.current = true;
    }
  }, [
    isMatchLoading,
    matchId,
    userId,
    gameState.whitePlayerId,
    gameState.timeControl,
    gameState.whiteTimeMs,
    gameState.blackTimeMs,
    gameState.lastMoveAt,
    gameState.pgn,
    gameState.variant,
    gameState.initialFen,
    gameState.status,
    parseTimeControl,
  ]);

  const isMyTurnFn = () => {
    if (!matchId) return true;
    if (gameState.status !== "in_progress") return false;
    if (variantSnapshot.turn === 'w' && userId !== gameState.whitePlayerId) return false;
    if (variantSnapshot.turn === 'b' && userId !== gameState.blackPlayerId) return false;
    return true;
  };

  const formatClock = (ms: number) => {
    if (ms <= 0) return "0:00";
    if (ms < 20000) {
      return (ms / 1000).toFixed(1) + "s";
    }
    const totalSeconds = Math.floor(ms / 1000);
    if (totalSeconds >= 3600) {
      const h = Math.floor(totalSeconds / 3600);
      const m = Math.floor((totalSeconds % 3600) / 60);
      return `${h}:${m.toString().padStart(2, "0")}:00`;
    }
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  // ── Online Game Preferences ────────────────────────────────────────────────
  const [clientPreferences, setClientPreferences] = useState(DEFAULT_CLIENT_PREFERENCES);

  useEffect(() => {
    setClientPreferences(loadClientPreferences());
  }, []);

  const onlinePreferences = clientPreferences.online;

  const updateOnlinePreferences = (updates: Partial<typeof onlinePreferences>) => {
    setClientPreferences((previous) => {
      const next = { ...previous, online: { ...previous.online, ...updates } };
      saveClientPreferences(next);
      return next;
    });
  };

  // ── Sound System ─────────────────────────────────────────────────────────────
  const audioPoolRef = useRef<Record<string, HTMLAudioElement[]>>({});
  const nextAudioRef = useRef<Record<string, number>>({});
  const audioUnlockedRef = useRef(false);
  const lowTimePlayedRef = useRef(false);
  const gameStartSoundPlayedRef = useRef<string | null>(null);
  const gameEndSoundPlayedRef = useRef<string | null>(null);

  // Preload all sound pools on mount
  useEffect(() => {
    if (typeof Audio === "undefined") return;
    for (const name of ALL_SOUND_NAMES) {
      if (!audioPoolRef.current[name]) {
        audioPoolRef.current[name] = Array.from({ length: 3 }, () => {
          const a = new Audio(`/sounds/${name}.mp3`);
          a.preload = "auto";
          try { a.load(); } catch {}
          return a;
        });
        nextAudioRef.current[name] = 0;
      }
    }

    const unlock = () => {
      if (audioUnlockedRef.current) return;
      audioUnlockedRef.current = true;
      for (const name of ALL_SOUND_NAMES) {
        const a = audioPoolRef.current[name]?.[0];
        if (!a) continue;
        try {
          a.muted = true;
          const p = a.play();
          if (p && typeof p.then === "function") {
            p.then(() => {
              a.pause();
              a.currentTime = 0;
              a.muted = false;
            }).catch(() => {
              a.muted = false;
            });
          } else {
            a.muted = false;
          }
        } catch {
          a.muted = false;
        }
      }
    };

    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    window.addEventListener("keydown", unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const playSound = useCallback((name: string) => {
    if (!soundEnabled) return;
    if (typeof Audio === "undefined") return;
    if (!audioPoolRef.current[name]) {
      audioPoolRef.current[name] = Array.from({ length: 3 }, () => {
        const a = new Audio(`/sounds/${name}.mp3`);
        a.preload = "auto";
        return a;
      });
      nextAudioRef.current[name] = 0;
    }
    const pool = audioPoolRef.current[name];
    const idx = nextAudioRef.current[name] ?? 0;
    const audio = pool[idx];
    const volume = Math.max(0, Math.min(1, (onlinePreferences.masterVolume ?? 80) / 100));
    audio.muted = false;
    audio.currentTime = 0;
    audio.volume = volume;
    audio.play().catch(() => {});
    nextAudioRef.current[name] = (idx + 1) % pool.length;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soundEnabled, onlinePreferences.masterVolume]);

  // ── Arrow / Highlight Drawing (right-click) ───────────────────────────────
  const [arrows, setArrows] = useState<{ from: Square; to: Square; color?: string }[]>([]);
  const [highlightedSquares, setHighlightedSquares] = useState<Square[]>([]);
  const rightClickStartRef = useRef<Square | null>(null);

  const handleBoardMouseDown = (e: React.MouseEvent, square: Square) => {
    if (e.button === 2) { e.preventDefault(); rightClickStartRef.current = square; }
  };
  const handleBoardMouseUp = (e: React.MouseEvent, square: Square) => {
    if (e.button !== 2) return;
    e.preventDefault();
    const from = rightClickStartRef.current;
    rightClickStartRef.current = null;
    if (!from) return;
    if (from === square) {
      setHighlightedSquares(prev => prev.includes(square) ? prev.filter(s => s !== square) : [...prev, square]);
    } else {
      setArrows(prev => {
        const exists = prev.find(a => a.from === from && a.to === square);
        return exists ? prev.filter(a => !(a.from === from && a.to === square)) : [...prev, { from, to: square }];
      });
    }
  };

  // ── Chat State ────────────────────────────────────────────────────────────────
  const [chatInput, setChatInput] = useState("");
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  const isAmIWhite = userId === gameState.whitePlayerId;
  const chatStatus = gameState.chatStatus;
  const iChatRequested = chatStatus === "pending_white" && isAmIWhite || chatStatus === "pending_black" && !isAmIWhite;
  const opponentChatRequested = chatStatus === "pending_white" && !isAmIWhite || chatStatus === "pending_black" && isAmIWhite;
  const chatEnabled = chatStatus === "enabled";

  const renderMove = (san: string, isWhite: boolean) => {
    if (!san) return null;
    const isDrop = san.includes("@");
    const pieceMatch = isDrop ? san.match(/^([PNBRQK])@/) : san.match(/^[NBRQK]/);
    const pieceLetter = pieceMatch ? pieceMatch[1] || pieceMatch[0] : null;
    const rest = isDrop ? san.slice(1) : pieceMatch ? san.slice(1) : san;

    return (
      <div className="flex items-center w-full gap-1">
        {pieceLetter && (
          <div className="w-3.5 h-3.5 flex items-center justify-center shrink-0 opacity-85">
            {getPieceIcon(isWhite ? pieceLetter : pieceLetter.toLowerCase(), pieceTheme)}
          </div>
        )}
        <span className="tabular-nums">{rest}</span>
      </div>
    );
  };

  const handleRequestChat = async () => {
    if (!matchId || !userId) return;
    const newStatus = isAmIWhite ? "pending_white" : "pending_black";
    sendChatStatus(newStatus);
    await setChatStatus(matchId, newStatus as any);
  };

  const handleAcceptChat = async () => {
    if (!matchId) return;
    sendChatStatus("enabled");
    await setChatStatus(matchId, "enabled");
  };

  const handleSendChat = () => {
    if (!chatInput.trim() || !userId || !chatEnabled) return;
    sendChatMessage(chatInput.trim(), userId);
    setChatInput("");
  };


  // Auto-join invite matches if we're not the creator
  useEffect(() => {
    if (matchId && gameState.status === "invite_only" && userId && gameState.whitePlayerId !== userId && gameState.blackPlayerId !== userId) {
      joinFriendMatch(matchId).then((res) => {
        if (res && !res.success) {
          toast.error(res.message || "Could not join match.");
          if (res.error === "self_in_game" && res.activeMatchId) {
            router.push(`/play/online?matchId=${res.activeMatchId}`);
          }
        }
      }).catch(console.error);
    }
  }, [matchId, gameState.status, userId, gameState.whitePlayerId, gameState.blackPlayerId, router]);

  // Board State
  const [game, setGame] = useState(new Chess());
  const [variantSnapshot, setVariantSnapshot] = useState<VariantGameSnapshot>(() =>
    replayVariantGame({ variant: "standard" })
  );
  const [selectedDropPiece, setSelectedDropPiece] = useState<DropPieceSymbol | null>(null);
  const gameRef = useRef(game);
  gameRef.current = game;
  const variantSnapshotRef = useRef(variantSnapshot);
  variantSnapshotRef.current = variantSnapshot;
  const turnMetaRef = useRef({
    matchId,
    status: gameState.status,
    userId,
    whitePlayerId: gameState.whitePlayerId,
    blackPlayerId: gameState.blackPlayerId,
  });
  turnMetaRef.current = {
    matchId,
    status: gameState.status,
    userId,
    whitePlayerId: gameState.whitePlayerId,
    blackPlayerId: gameState.blackPlayerId,
  };
    
  useEffect(() => {
    if (gameState.status !== 'in_progress') return;
    let lastTime = performance.now();
    
    const interval = setInterval(() => {
      const now = performance.now();
      const delta = now - lastTime;
      lastTime = now;

      const meta = turnMetaRef.current;
      const g = variantSnapshotRef.current;
      const myTurn = !meta.matchId
        ? true
        : meta.status !== "in_progress"
          ? false
          : !((g.turn === 'w' && meta.userId !== meta.whitePlayerId) || (g.turn === 'b' && meta.userId !== meta.blackPlayerId));

      if (myTurn) {
        setMyClock(prev => {
          const next = Math.max(0, prev - delta);
          if (next > 0 && next <= 10000 && !lowTimePlayedRef.current && onlinePreferences.lowTimeWarning) {
            lowTimePlayedRef.current = true;
            setTimeout(() => playSound("tenseconds"), 0);
          }
          if (next <= 0 && !timeoutHandledRef.current && meta.matchId && meta.status === "in_progress" && meta.userId) {
            timeoutHandledRef.current = true;
            const oppId = meta.userId === meta.whitePlayerId ? meta.blackPlayerId : meta.whitePlayerId;
            if (oppId) {
              const pgnNow = buildVariantPgn(g.variant, g.initialFen, g.history);
              setTimeout(() => {
                playSound("game-end");
                sendGameOver("finished", oppId, "by Timeout", pgnNow);
                syncGameState(meta.matchId!, pgnNow, "finished", oppId);
              }, 0);
            }
          }
          return next;
        });
      } else {
        setOpponentClock(prev => Math.max(0, prev - delta));
      }
    }, 100);
    return () => clearInterval(interval);
  }, [gameState.status, sendGameOver, playSound, onlinePreferences.lowTimeWarning]);

  const [boardState, setBoardState] = useState<(string | null)[][]>(() => {
    const g = new Chess();
    return g.board().map(row => row.map(p => p ? `${p.color}${p.type}` : null));
  });

  // Sync network state (all variants + initialFen + moves) to local board and trigger move audio
  useEffect(() => {
    const targetPgn = gameState.pgn || "";
    const targetVariant = normalizeVariantId(gameState.variant);
    const targetFen = gameState.initialFen;

    const currentPgn = buildVariantPgn(
      variantSnapshotRef.current.variant,
      variantSnapshotRef.current.initialFen,
      variantSnapshotRef.current.history
    );

    if (
      targetVariant === variantSnapshotRef.current.variant &&
      targetPgn === currentPgn &&
      (!targetFen || targetFen === variantSnapshotRef.current.initialFen)
    ) {
      return;
    }

    const prevLen = variantSnapshotRef.current.history.length;
    const nextSnap = replayVariantGame({
      variant: targetVariant,
      initialFen: targetFen,
      pgn: targetPgn,
    });

    if (nextSnap.history.length > prevLen && prevLen > 0) {
      setOpponentClock(prev => prev + getIncrementMs(gameState.timeControl));
    }

    setVariantSnapshot(nextSnap);
    setGame(nextSnap.chess);
    setBoardState(
      nextSnap.board.map(row => row.map(p => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null)))
    );

    if (nextSnap.history.length > prevLen && nextSnap.history.length > 0) {
      const lm = nextSnap.lastMoveMeta;
      if (lm) {
        setDisplayLastMove({ from: lm.from ?? lm.to, to: lm.to });
        if (lm.from) {
          setLastAnimatedMove({
            from: lm.from,
            to: lm.to,
            rookFrom: lm.rookFrom,
            rookTo: lm.rookTo,
            key: Date.now() + Math.random(),
          });
        } else {
          setLastAnimatedMove(null);
        }
      }

      if (nextSnap.isGameOver) {
        playSound("game-end");
        setTimeout(() => {
          if (nextSnap.chess.isCheckmate()) {
            const epicAch = ACHIEVEMENTS.find(a => a.title === "The Immortal King") || ACHIEVEMENTS[0];
            showAchievement(epicAch as any);
          }
        }, 1000);
      } else if (nextSnap.inCheck) {
        playSound("move-check");
      } else if (lm?.wasPromotion) {
        playSound("promote");
      } else if (lm?.wasCastle) {
        playSound("castle");
      } else if (lm?.wasCapture) {
        playSound("capture");
      } else {
        playSound("move-opponent");
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState.pgn, gameState.initialFen, gameState.variant]);
  
  const [isBoardFlipped, setIsBoardFlipped] = useState(false);
  
  // Auto-flip for black player
  useEffect(() => {
    if (userId && gameState.blackPlayerId === userId) {
      setIsBoardFlipped(true);
    } else {
      setIsBoardFlipped(false);
    }
  }, [userId, gameState.blackPlayerId]);

  // Reset local board/UI state whenever matchId changes (new match, rematch, or leaving to lobby)
  useEffect(() => {
    setIsInGame(false);
    setIsFriendInvite(isFriendInviteParam);
    const freshSnap = replayVariantGame({ variant: "standard" });
    setVariantSnapshot(freshSnap);
    setGame(freshSnap.chess);
    setBoardState(freshSnap.board.map(row => row.map(p => p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : null)));
    setSelectedDropPiece(null);
    abortTriggeredRef.current = false;
    setAbortTimer(null);
    setDisplayLastMove(null);
    setLastAnimatedMove(null);
    setSelectedSquare(null);
    setDraggedSquare(null);
    setDragOverSquare(null);
    setLegalTargets([]);
    setArrows([]);
    setHighlightedSquares([]);
    setDrawOfferSent(false);
    setShowResignConfirm(false);
    clockInitialized.current = false;
    timeoutHandledRef.current = false;
    lowTimePlayedRef.current = false;
    const defaultMs = parseTimeControl(null);
    setMyClock(defaultMs);
    setOpponentClock(defaultMs);
    setRematchSent(false);
    setRematchSentCountdown(10);
    setRematchOfferCountdown(10);
    myRematchMatchIdRef.current = null;
    rematchAbortedRef.current = false;
    toastShownRef.current = false;
    setInGameTab("moves");
    setUnreadChat(false);
    lastSeenChatCountRef.current = 0;
    gamificationIncrementsRef.current = {};

    if (matchId) {
      setActiveTab("new_game");
      setIsSearching(false);
    }
  }, [matchId, isFriendInviteParam, parseTimeControl]);

  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [draggedSquare, setDraggedSquare] = useState<Square | null>(null);
  const [dragOverSquare, setDragOverSquare] = useState<Square | null>(null);
  const [legalTargets, setLegalTargets] = useState<Square[]>([]);
  const [displayLastMove, setDisplayLastMove] = useState<{from: string, to: string} | null>(null);
  const [lastAnimatedMove, setLastAnimatedMove] = useState<{
    from: Square;
    to: Square;
    rookFrom?: Square;
    rookTo?: Square;
    key: number;
  } | null>(null);

  // In-game transition state
  const [isInGame, setIsInGame] = useState(false);
  const [inGameTab, setInGameTab] = useState<"moves" | "chat" | "info">("moves");
  const [unreadChat, setUnreadChat] = useState(false);
  const lastSeenChatCountRef = useRef(0);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const opponentId = userId
    ? (userId === gameState.whitePlayerId ? gameState.blackPlayerId : gameState.whitePlayerId)
    : null;
  const rtcActive = isInGame && gameState.status !== "finished" && gameState.status !== "abandoned";
  const {
    isVideoOn,
    isAudioOn,
    localStream,
    remoteStream,
    opponentMedia,
    rtcConnectionState,
    toggleVideo,
    toggleAudio,
  } = useMatchMediaRTC({
    matchId,
    userId,
    opponentId,
    active: rtcActive,
  });

  const showFaceBoxes = isInGame && (isVideoOn || opponentMedia.video);

  useEffect(() => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    if (remoteStream && remoteStream.getAudioTracks().length > 0) {
      audioEl.srcObject = remoteStream;
      audioEl.play().catch(() => {});
    } else {
      audioEl.srcObject = null;
    }
  }, [remoteStream]);

  // Lock page viewport scroll inside an active match
  useEffect(() => {
    if (!isInGame) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [isInGame]);

  // Track whether this is a friend invite match (invite_only → in_progress)
  // Detected via URL param (set by acceptor) or by seeing invite_only status (set by inviter)
  const [isFriendInvite, setIsFriendInvite] = useState(isFriendInviteParam);

  useEffect(() => {
    if (gameState.status === "invite_only") {
      setIsFriendInvite(true); // inviter side: they created the match
    }
  }, [gameState.status]);

  // Transition to in-game: immediate for friend invites, 1.5s delay for matchups
  useEffect(() => {
    if (gameState.status === "in_progress" && !isInGame) {
      if (matchId && gameStartSoundPlayedRef.current !== matchId) {
        gameStartSoundPlayedRef.current = matchId;
        playSound("game-start");
      }
      if (isFriendInvite) {
        setIsInGame(true); // instant — no connection screen needed
      } else {
        const timer = setTimeout(() => setIsInGame(true), 1500);
        return () => clearTimeout(timer);
      }
    } else if (gameState.status === "waiting" || gameState.status === "invite_only") {
      setIsInGame(false); // Reset to lobby when waiting for opponent
    }
    if ((gameState.status === "finished" || gameState.status === "abandoned") && isInGame && matchId && gameEndSoundPlayedRef.current !== matchId) {
      gameEndSoundPlayedRef.current = matchId;
      playSound("game-end");
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameState.status, isFriendInvite, matchId, isInGame]);


  const [showSettings, setShowSettings] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<"boards" | "pieces">("boards");
  const [showResignConfirm, setShowResignConfirm] = useState(false);
  const [ignoreDrawOffers, setIgnoreDrawOffers] = useState(false);
  const [drawOfferSent, setDrawOfferSent] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeSettingsModalTab, setActiveSettingsModalTab] = useState("board");

  // Play notify sound on incoming draw offer
  useEffect(() => {
    if (drawOfferReceived) {
      playSound("notify");
    }
  }, [drawOfferReceived, playSound]);

  // Play notify sound when opponent sends a chat request
  useEffect(() => {
    if (opponentChatRequested && inGameTab !== "chat") {
      playSound("notify");
    }
  }, [opponentChatRequested, inGameTab, playSound]);

  // ── Rematch / Play Again Countdown + Simultaneous Press Convergence ──────────
  useEffect(() => {
    if (!rematchSent) return;
    if (rematchSentCountdown <= 0) {
      const createdId = myRematchMatchIdRef.current;
      myRematchMatchIdRef.current = null;
      setRematchSent(false);
      setRematchSentCountdown(10);
      if (createdId) {
        sendRematchCancel(createdId).catch(() => {});
        cancelOpenMatch(createdId).catch(() => {});
      }
      toast.info("Play again request expired.");
      return;
    }
    const t = setTimeout(() => setRematchSentCountdown(prev => prev - 1), 1000);
    return () => clearTimeout(t);
  }, [rematchSent, rematchSentCountdown, sendRematchCancel]);

  useEffect(() => {
    if (!rematchOfferReceived) return;

    // Simultaneous Play Again press: deterministically converge on one match!
    if (rematchSent && userId) {
      const oppSenderId = rematchOfferReceived.senderId;
      const iAmCanonicalHost = oppSenderId ? userId < oppSenderId : userId === gameState.whitePlayerId;
      if (iAmCanonicalHost) {
        // Keep my created match (or in-flight creation) and wait for opponent's automatic accept
        setRematchOfferReceived(null);
        return;
      } else {
        // Secondary side: abort/cancel any own match and auto-accept opponent's match
        rematchAbortedRef.current = true;
        const myDuplicateId = myRematchMatchIdRef.current;
        const targetMatchId = rematchOfferReceived.newMatchId;
        myRematchMatchIdRef.current = null;
        setRematchSent(false);
        setRematchOfferReceived(null);
        (async () => {
          if (myDuplicateId) {
            sendRematchCancel(myDuplicateId).catch(() => {});
            cancelOpenMatch(myDuplicateId).catch(() => {});
          }
          const res = await joinFriendMatch(targetMatchId);
          if (res && !res.success) {
            toast.error(res.message || "Could not join rematch.");
            return;
          }
          await sendRematchAccept(targetMatchId);
          router.push(`/play/online?matchId=${targetMatchId}&invite=1`);
        })();
        return;
      }
    }

    playSound("notify");
    setRematchOfferCountdown(10);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rematchOfferReceived]);

  useEffect(() => {
    if (!rematchOfferReceived) return;
    if (rematchOfferCountdown <= 0) {
      setRematchOfferReceived(null);
      return;
    }
    const t = setTimeout(() => setRematchOfferCountdown(prev => prev - 1), 1000);
    return () => clearTimeout(t);
  }, [rematchOfferReceived, rematchOfferCountdown, setRematchOfferReceived]);

  useEffect(() => {
    if (!rematchAcceptedMatchId) return;
    myRematchMatchIdRef.current = null;
    setRematchSent(false);
    const nextId = rematchAcceptedMatchId;
    setRematchAcceptedMatchId(null);
    router.push(`/play/online?matchId=${nextId}&invite=1`);
  }, [rematchAcceptedMatchId, setRematchAcceptedMatchId, router]);

  useEffect(() => {
    if (!rematchDeclined) return;
    const createdId = myRematchMatchIdRef.current;
    myRematchMatchIdRef.current = null;
    setRematchSent(false);
    setRematchSentCountdown(10);
    setRematchDeclined(false);
    if (createdId) {
      cancelOpenMatch(createdId).catch(() => {});
    }
    toast.info("Opponent declined play again.");
  }, [rematchDeclined, setRematchDeclined]);
  const [abandonTimer, setAbandonTimer] = useState<number | null>(null);
  const abandonAutoResignedRef = useRef(false);

  // Chess.com disconnect timer: (BaseSeconds + 40 * IncrementSeconds) * 0.1, clamped [30s, 180s]
  const getAbandonTimeoutSeconds = useCallback((tc: string | null): number => {
    if (!tc) return 60;
    let baseSec = 600;
    let incSec = 0;
    const minMatch = tc.match(/^(\d+)min$/);
    const incMatch = tc.match(/^(\d+)\|(\d+)$/);
    const secMatch = tc.match(/^(\d+)s$/);
    const dayMatch = tc.match(/^(\d+)d$/);
    if (incMatch) {
      baseSec = parseInt(incMatch[1], 10) * 60;
      incSec = parseInt(incMatch[2], 10);
    } else if (minMatch) {
      baseSec = parseInt(minMatch[1], 10) * 60;
    } else if (secMatch) {
      baseSec = parseInt(secMatch[1], 10);
    } else if (dayMatch) {
      return 180;
    }
    const raw = (baseSec + 40 * incSec) * 0.1;
    return Math.round(Math.min(180, Math.max(30, raw)));
  }, []);

  useEffect(() => {
    abandonAutoResignedRef.current = false;
  }, [matchId]);

  useEffect(() => {
    if (!isInGame || gameState.status !== 'in_progress') {
      setAbandonTimer(null);
      return;
    }
    if (gameState.opponentOnline) {
      abandonAutoResignedRef.current = false;
      setAbandonTimer(null);
      return;
    }
    // Slight 1.2s presence settle grace before showing disconnect countdown
    let interval: ReturnType<typeof setInterval> | null = null;
    const startTimeout = setTimeout(() => {
      const initialSeconds = getAbandonTimeoutSeconds(gameState.timeControl);
      setAbandonTimer(initialSeconds);
      interval = setInterval(() => {
        setAbandonTimer(prev => {
          if (prev === null || prev <= 0) {
            if (interval) clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }, 1200);
    return () => {
      clearTimeout(startTimeout);
      if (interval) clearInterval(interval);
    };
  }, [isInGame, gameState.opponentOnline, gameState.status, gameState.timeControl, getAbandonTimeoutSeconds]);

  // Auto-resign disconnected opponent once Chess.com abandonment countdown reaches 0
  useEffect(() => {
    if (
      !isInGame ||
      !matchId ||
      !userId ||
      gameState.status !== 'in_progress' ||
      gameState.opponentOnline ||
      abandonTimer !== 0 ||
      abandonAutoResignedRef.current
    ) {
      return;
    }
    if (userId !== gameState.whitePlayerId && userId !== gameState.blackPlayerId) return;
    abandonAutoResignedRef.current = true;
    playSound("game-end");
    sendGameOver('abandoned', userId, 'by Abandonment', game.pgn());
    syncGameState(matchId, game.pgn(), 'abandoned', userId);
  }, [isInGame, matchId, userId, gameState.status, gameState.opponentOnline, gameState.whitePlayerId, gameState.blackPlayerId, abandonTimer, playSound, sendGameOver, game]);

  // Chess.com-style move-1 abort countdown when both players are connected and first full move hasn't completed
  useEffect(() => {
    if (
      !isInGame ||
      gameState.status !== "in_progress" ||
      !gameState.opponentOnline ||
      variantSnapshot.history.length >= 2
    ) {
      setAbortTimer(null);
      return;
    }
    const baseMs = parseTimeControl(gameState.timeControl);
    const initialAbortSec = baseMs <= 2 * 60 * 1000 ? 20 : baseMs < 10 * 60 * 1000 ? 30 : 60;
    setAbortTimer(initialAbortSec);
    const iv = setInterval(() => {
      setAbortTimer(prev => {
        if (prev === null || prev <= 0) {
          clearInterval(iv);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [isInGame, gameState.status, gameState.opponentOnline, variantSnapshot.history.length, gameState.timeControl, parseTimeControl]);

  useEffect(() => {
    if (
      !isInGame ||
      !matchId ||
      !userId ||
      gameState.status !== "in_progress" ||
      !gameState.opponentOnline ||
      variantSnapshot.history.length >= 2 ||
      abortTimer !== 0 ||
      abortTriggeredRef.current
    ) {
      return;
    }
    abortTriggeredRef.current = true;
    const pgnNow = buildVariantPgn(variantSnapshot.variant, variantSnapshot.initialFen, variantSnapshot.history);
    sendGameOver("aborted", null, "Game Aborted", pgnNow);
    syncGameState(matchId, pgnNow, "aborted", null);
  }, [isInGame, matchId, userId, gameState.status, gameState.opponentOnline, variantSnapshot, abortTimer, sendGameOver]);

  // ── Elo Toast ─────────────────────────────────────────────────────────────────
  const toastShownRef = useRef(false);

  useEffect(() => {
    if ((gameState.status === 'finished' || (gameState.status === 'abandoned' && Boolean(gameState.winnerId))) && gameState.isRated && myProfile && userId && !toastShownRef.current) {
      toastShownRef.current = true;
      const timer = setTimeout(async () => {
        const { data } = await createSupabaseBrowserClient().from("profiles").select("rating").eq("id", userId).single();
        if (data) {
          const newRating = Math.round(data.rating);
          const diff = newRating - myProfile.rating;
          if (diff !== 0) {
            toast.success(`Rating Update: ${newRating} (${diff > 0 ? '+' : ''}${diff})`, {
              icon: <TrendingUp className="w-4 h-4 text-[var(--text-primary)]" />,
              duration: 5000,
            });
            setMyProfile(prev => prev ? { ...prev, rating: newRating } : prev);
          }
        }
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [gameState.status, gameState.isRated, myProfile, userId]);

  // ── Game Over Reason ──────────────────────────────────────────────────────────
  const getGameOverReasonLabel = () => {
    if (gameState.status === 'aborted') return 'Game Aborted';
    if (gameState.status === 'abandoned') return 'by Abandonment';
    if (variantSnapshot.gameOverReason) return variantSnapshot.gameOverReason;
    if (gameState.gameOverReason) return gameState.gameOverReason;
    if (gameState.status === 'finished' && gameState.winnerId) return 'by Resignation';
    if (gameState.status === 'finished' && !gameState.winnerId) return 'by Agreement';
    return '';
  };

  const handleAnalyzeGame = () => {
    if (!matchId) return;
    const verboseMoves = game.history({ verbose: true });
    const startHeader = game.getHeaders()?.FEN;
    const replay = new Chess(startHeader || undefined);
    const fenHistory = [replay.fen()];
    const sanMoves: string[] = [];
    for (const m of verboseMoves) {
      replay.move(m.san);
      fenHistory.push(replay.fen());
      sanMoves.push(m.san);
    }
    const isWhite = userId === gameState.whitePlayerId;
    const outcome = !gameState.winnerId ? "draw" : gameState.winnerId === userId ? "win" : "loss";
    const resultTag = !gameState.winnerId ? "1/2-1/2" : gameState.winnerId === gameState.whitePlayerId ? "1-0" : "0-1";
    const entry = {
      id: matchId,
      createdAt: new Date().toISOString(),
      finalFen: game.fen(),
      fenHistory,
      sanMoves,
      moveCount: sanMoves.length,
      timeControlMinutes: Math.max(1, Math.round(parseTimeControl(gameState.timeControl) / 60000)),
      playerSide: isWhite ? "w" : "b",
      opponentLabel: opponentProfile?.username ?? "Opponent",
      outcome,
      outcomeLabel: outcome === "win" ? "Won" : outcome === "loss" ? "Lost" : "Draw",
      title: `vs ${opponentProfile?.username ?? "Opponent"}`,
      reason: getGameOverReasonLabel().replace(/^by\s+/i, "") || "Completed",
      resultTag,
      whiteLabel: isWhite ? (myProfile?.username ?? "White") : (opponentProfile?.username ?? "White"),
      blackLabel: isWhite ? (opponentProfile?.username ?? "Black") : (myProfile?.username ?? "Black"),
    };
    try {
      const raw = window.localStorage.getItem("ChessLearn.bot.replayArchive.v1");
      const prev = raw ? JSON.parse(raw) : [];
      const next = [entry, ...(Array.isArray(prev) ? prev.filter((item: any) => item?.id !== matchId) : [])].slice(0, 60);
      window.localStorage.setItem("ChessLearn.bot.replayArchive.v1", JSON.stringify(next));
    } catch (e) {
      console.error("Failed to save game for analysis:", e);
    }
    router.push(`/analysis?id=${matchId}`);
  };
  
  const [activeTab, setActiveTab] = useState<"new_game" | "games" | "players">(
    (searchParams.get("tab") as any) || "new_game"
  );

  useEffect(() => {
    if (matchId) {
      setActiveTab("new_game");
    } else {
      const tab = searchParams.get("tab");
      if (tab === "players" || tab === "games" || tab === "new_game") {
        setActiveTab(tab as any);
      }
    }
  }, [matchId, searchParams]);
  const [selectedTimeControl, setSelectedTimeControl] = useState("10min");
  const [showMoreControls, setShowMoreControls] = useState(false);
  const [isRated, setIsRated] = useState(true);

  // Variant Preview State
  const [previewVariant, setPreviewVariant] = useState<string | null>(null);
  const [previewBoardState, setPreviewBoardState] = useState<(string | null)[][] | null>(null);
  const [previewFrame, setPreviewFrame] = useState<VariantShowcaseFrame | null>(null);
  const [selectedVariant, setSelectedVariant] = useState("standard");
  const [customFen, setCustomFen] = useState("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  const [customEditorPiece, setCustomEditorPiece] = useState<string | "erase" | null>(null);

  const activePreviewVariant =
    !matchId && previewFrame
      ? normalizeVariantId(previewVariant || selectedVariant)
      : null;

  const atomicPreviewBlastSquares =
    activePreviewVariant === "atomic" && previewFrame?.snapshot.lastMoveMeta?.wasCapture
      ? getAtomicBlastRadiusSquares(previewFrame.snapshot.lastMoveMeta.to)
      : [];

  useEffect(() => {
    if (matchId || (previewVariant === null && selectedVariant === "standard")) {
      setPreviewBoardState(null);
      setPreviewFrame(null);
      if (!matchId) {
        setDisplayLastMove(null);
        setLastAnimatedMove(null);
      }
      return;
    }

    const variantToPreview = normalizeVariantId(previewVariant || selectedVariant);
    if (variantToPreview === "custom") {
      try {
        const snap = replayVariantGame({
          variant: "custom",
          initialFen: customFen,
          pgn: "",
        });
        setPreviewFrame(null);
        setPreviewBoardState(
          snap.board.map((r) => r.map((p) => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null)))
        );
      } catch {
        setPreviewFrame(null);
        setPreviewBoardState(null);
      }
      setDisplayLastMove(null);
      setLastAnimatedMove(null);
      return;
    }

    const defs = VARIANT_SHOWCASES[variantToPreview];
    const showcaseSets = defs.map((def) => buildVariantShowcaseFrames(variantToPreview, def, defs.length));
    let setIdx = 0;
    let frameIdx = 0;

    const applyShowcaseFrame = (frame: VariantShowcaseFrame, resetHighlights: boolean) => {
      setPreviewFrame(frame);
      setPreviewBoardState(
        frame.snapshot.board.map((r) => r.map((p) => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null)))
      );

      if (resetHighlights || !frame.snapshot.lastMoveMeta) {
        setDisplayLastMove(null);
        setLastAnimatedMove(null);
        return;
      }

      if (!frame.isEndPause) {
        const lm = frame.snapshot.lastMoveMeta;
        setDisplayLastMove({ from: lm.from ?? lm.to, to: lm.to });
        if (lm.from) {
          setLastAnimatedMove({
            from: lm.from,
            to: lm.to,
            rookFrom: lm.rookFrom,
            rookTo: lm.rookTo,
            key: Date.now() + Math.random(),
          });
        } else {
          setLastAnimatedMove(null);
        }
      }
    };

    applyShowcaseFrame(showcaseSets[0][0], true);

    if (showcaseSets.length === 1 && showcaseSets[0].length <= 1) {
      return;
    }

    const interval = setInterval(() => {
      frameIdx += 1;
      if (frameIdx >= showcaseSets[setIdx].length) {
        frameIdx = 0;
        setIdx = (setIdx + 1) % showcaseSets.length;
      }
      applyShowcaseFrame(showcaseSets[setIdx][frameIdx], frameIdx === 0);
    }, 1100);

    return () => {
      clearInterval(interval);
    };
  }, [matchId, previewVariant, selectedVariant, customFen]);

  const handleBoardThemeChange = (theme: string) => {
    setBoardTheme(theme);
  };

  const handlePieceThemeChange = (theme: string) => {
    setPieceTheme(theme);
  };

  const handleSoundEnabledChange = (enabled: boolean) => {
    setSoundEnabled(enabled);
  };

  const updateBoardFromSnapshot = (snap: VariantGameSnapshot) => {
    setVariantSnapshot(snap);
    setGame(snap.chess);
    setBoardState(
      snap.board.map(row => row.map(p => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null)))
    );
  };

  const finalizeVariantMove = (
    result: NonNullable<ReturnType<typeof applyVariantMove>>,
    sourceSquare?: Square,
    targetSquare?: Square,
    skipSlide = false
  ) => {
    const moverWasWhite = variantSnapshot.turn === "w";
    const verboseHistory = result.next.chess.history({ verbose: true });
    const lastVerbose = verboseHistory[verboseHistory.length - 1];

    if (lastVerbose) {
      const inc = evaluateMoveAchievements(lastVerbose, userId === gameState.whitePlayerId);
      for (const [title, val] of Object.entries(inc)) {
        gamificationIncrementsRef.current[title] = (gamificationIncrementsRef.current[title] || 0) + val;
        const baseline = gamificationState[title];
        if (baseline && !baseline.unlocked) {
          const currentProgress = baseline.current + gamificationIncrementsRef.current[title];
          if (currentProgress === baseline.max) {
            const achInfo = ACHIEVEMENTS.find(a => a.title === title);
            if (achInfo) {
              showAchievement(achInfo as any);
              setGamificationState(prev => ({
                ...prev,
                [title]: { ...baseline, current: baseline.max, unlocked: true },
              }));
            }
          }
        }
      }
    }

    updateBoardFromSnapshot(result.next);
    if (sourceSquare && targetSquare) {
      setDisplayLastMove({ from: sourceSquare, to: targetSquare });
      if (!skipSlide) {
        setLastAnimatedMove({
          from: sourceSquare,
          to: targetSquare,
          rookFrom: result.rookFrom,
          rookTo: result.rookTo,
          key: Date.now() + Math.random(),
        });
      } else {
        setLastAnimatedMove(null);
      }
    } else if (targetSquare) {
      setDisplayLastMove({ from: targetSquare, to: targetSquare });
      setLastAnimatedMove(null);
    }

    setSelectedSquare(null);
    setSelectedDropPiece(null);
    setLegalTargets([]);
    setArrows([]);
    setHighlightedSquares([]);

    if (result.next.isGameOver) {
      playSound("game-end");
      const endInc = evaluateGameEndAchievements(result.next.chess, userId === gameState.whitePlayerId);
      for (const [title, val] of Object.entries(endInc)) {
        gamificationIncrementsRef.current[title] = (gamificationIncrementsRef.current[title] || 0) + val;
      }
      fetch("/api/gamification/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ increments: gamificationIncrementsRef.current }),
      })
        .then(res => res.json())
        .then(data => {
          if (data.newUnlocks) {
            data.newUnlocks.forEach((title: string, i: number) => {
              const achInfo = ACHIEVEMENTS.find(a => a.title === title);
              if (achInfo) {
                setTimeout(() => showAchievement(achInfo as any), i * 1500);
                setGamificationState(prev => ({
                  ...prev,
                  [title]: { current: achInfo.maxProgress || 1, max: achInfo.maxProgress || 1, unlocked: true },
                }));
              }
            });
          }
        })
        .catch(err => console.error(err));
    } else if (result.next.inCheck) {
      playSound("move-check");
    } else if (result.wasPromotion) {
      playSound("promote");
    } else if (result.wasCastle) {
      playSound("castle");
    } else if (result.wasCapture) {
      playSound("capture");
    } else {
      playSound("move-self");
    }

    if (matchId) {
      const incMs = getIncrementMs(gameState.timeControl);
      const nextMyMs = Math.max(0, Math.round(myClockRef.current + incMs));
      const nextOppMs = Math.max(0, Math.round(opponentClockRef.current));
      if (incMs > 0) {
        setMyClock(nextMyMs);
      }
      const whiteTimeMs = moverWasWhite ? nextMyMs : nextOppMs;
      const blackTimeMs = moverWasWhite ? nextOppMs : nextMyMs;

      sendMove(result.pgn, result.token, { whiteTimeMs, blackTimeMs });

      if (result.next.isGameOver) {
        let winnerId: string | null = null;
        if (result.next.winnerColor === "w") winnerId = gameState.whitePlayerId;
        else if (result.next.winnerColor === "b") winnerId = gameState.blackPlayerId;
        sendGameOver("finished", winnerId, result.next.gameOverReason ?? undefined, result.pgn);
        syncGameState(matchId, result.pgn, "finished", winnerId);
      } else {
        commitOnlineMove(matchId, result.pgn, whiteTimeMs, blackTimeMs);
      }
    }
  };

  const makeMove = (sourceSquare: Square, targetSquare: Square, promotionPiece = 'q', skipSlide = false) => {
    const res = applyVariantMove(variantSnapshot, {
      type: "move",
      from: sourceSquare,
      to: targetSquare,
      promotion: promotionPiece as any,
    });
    if (res) {
      finalizeVariantMove(res, sourceSquare, targetSquare, skipSlide);
    }
  };

  const handleDropPieceOnSquare = (targetSquare: Square) => {
    if (!selectedDropPiece) return false;
    const res = applyVariantMove(variantSnapshot, {
      type: "drop",
      piece: selectedDropPiece,
      to: targetSquare,
    });
    if (res) {
      finalizeVariantMove(res, undefined, targetSquare, true);
      return true;
    }
    playSound("illegal");
    setSelectedDropPiece(null);
    setLegalTargets([]);
    return false;
  };

  const handleSquareClick = (square: Square) => {
    if (onlinePreferences.moveMethod === "drag") return;
    if (!isMyTurnFn()) return;
    setArrows([]);
    setHighlightedSquares([]);

    if (selectedDropPiece) {
      if (legalTargets.includes(square)) {
        handleDropPieceOnSquare(square);
        return;
      }
      setSelectedDropPiece(null);
      setLegalTargets([]);
    }

    if (selectedSquare === square) {
      setSelectedSquare(null);
      setLegalTargets([]);
      return;
    }

    if (selectedSquare && legalTargets.includes(square)) {
      makeMove(selectedSquare, square, 'q', false);
      return;
    }

    const piece = variantSnapshot.chess.get(square);
    if (piece && piece.color === variantSnapshot.turn) {
      setSelectedSquare(square);
      const moves = getVariantLegalMoves(variantSnapshot, square);
      setLegalTargets(moves.map(m => m.to));
    } else {
      if (selectedSquare) {
        playSound("illegal");
      }
      setSelectedSquare(null);
      setLegalTargets([]);
    }
  };

  const handleDragStart = (e: React.DragEvent, square: Square) => {
    if (onlinePreferences.moveMethod === "click" || !isMyTurnFn()) {
      e.preventDefault();
      return;
    }
    const piece = variantSnapshot.chess.get(square);
    if (piece && piece.color === variantSnapshot.turn) {
      setSelectedDropPiece(null);
      setDraggedSquare(square);
      const moves = getVariantLegalMoves(variantSnapshot, square);
      setLegalTargets(moves.map(m => m.to));
      
      const pieceImg = e.currentTarget.querySelector('img');
      if (pieceImg) {
        const size = pieceImg.getBoundingClientRect();
        e.dataTransfer.setDragImage(pieceImg, size.width / 2, size.height / 2);
      }
    } else {
      e.preventDefault();
    }
  };

  const handleDrop = (e: React.DragEvent, square: Square) => {
    if (draggedSquare) {
      if (legalTargets.includes(square)) {
        makeMove(draggedSquare, square, 'q', true);
      } else if (draggedSquare !== square) {
        playSound("illegal");
      }
    }
    setDraggedSquare(null);
    setDragOverSquare(null);
    setSelectedSquare(null);
    setLegalTargets([]);
  };

  useEffect(() => {
    if (inGameTab === "chat") {
      setUnreadChat(false);
      lastSeenChatCountRef.current = chatMessages.length;
      return;
    }
    if (chatMessages.length > lastSeenChatCountRef.current) {
      const newMessages = chatMessages.slice(lastSeenChatCountRef.current);
      lastSeenChatCountRef.current = chatMessages.length;
      if (newMessages.some((m) => m.senderId !== userId)) {
        setUnreadChat(true);
        playSound("notify");
      }
    }
  }, [chatMessages, inGameTab, userId, playSound]);

  const movesEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (inGameTab === "moves") {
      movesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [game.history().length, inGameTab]);

  return (
    <>
      {bughouseId ? (
        <BughouseArena
          bughouseId={bughouseId}
          userId={userId}
          boardTheme={boardTheme}
          pieceTheme={pieceTheme}
          playSound={playSound}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />
      ) : (
        <main className={`${isInGame ? 'h-[100dvh] max-h-[100dvh] overflow-hidden' : 'min-h-screen overflow-x-hidden'} bg-[var(--bg)] transition-colors duration-700 font-sans flex flex-col items-center`}>
      {!isInGame && <Navbar />}
      {isInGame && <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />}
      
      <div className={`flex-1 w-full max-w-[1536px] flex flex-col lg:flex-row items-stretch justify-center px-3 sm:px-4 transition-all duration-700 ${isInGame ? 'pt-2 pb-2 lg:pt-4 lg:pb-4 h-full min-h-0 overflow-hidden gap-2 lg:gap-6 xl:gap-10' : 'gap-6 lg:gap-12 lg:items-start pt-24 pb-12'}`}>
        
        {/* Left Side: Face Boxes (optional) + Board */}
        <div className={`w-full flex-1 flex flex-col items-center relative transition-all duration-700 ${isInGame ? 'lg:w-auto lg:pr-14 justify-center lg:items-center min-h-0' : 'lg:w-[60%] justify-center lg:items-start lg:justify-end bg-[var(--bg-alt)] p-2 sm:p-4 lg:p-0 rounded-2xl border lg:border-none border-[var(--border)] lg:bg-transparent'}`}>
          <div className={`w-full flex flex-col lg:flex-row items-center ${!isInGame && activePreviewVariant === "bughouse" ? 'lg:items-start lg:justify-end lg:gap-3 xl:gap-4' : 'justify-center'} transition-all duration-500 ${isInGame && showFaceBoxes ? 'lg:gap-3 xl:gap-5' : ''}`}>
            {!isInGame &&
              activePreviewVariant === "bughouse" &&
              previewFrame?.partnerSnapshot && (
                <BughousePreviewPartnerCard
                  mainSnapshot={previewFrame.snapshot}
                  partnerSnapshot={previewFrame.partnerSnapshot}
                  boardTheme={boardTheme}
                  pieceTheme={pieceTheme}
                  moveSan={previewFrame.moveSan}
                />
              )}
            {isInGame && showFaceBoxes && (
              <div
                data-testid="face-boxes-rail"
                className="hidden lg:flex flex-col justify-center gap-3 w-[152px] xl:w-[188px] 2xl:w-[208px] shrink-0 self-stretch py-1 animate-in fade-in slide-in-from-left-4 duration-500"
              >
                <FaceVideoBox
                  testId="opponent-face-box"
                  stream={remoteStream}
                  videoEnabled={opponentMedia.video}
                  audioEnabled={opponentMedia.audio}
                  name={opponentProfile?.username ?? "Opponent"}
                />
                <FaceVideoBox
                  testId="self-face-box"
                  stream={localStream}
                  videoEnabled={isVideoOn}
                  audioEnabled={isAudioOn}
                  name={myProfile?.username ?? "You"}
                  mirrored
                  isSelf
                />
              </div>
            )}

            {isInGame && showFaceBoxes && (
              <div className="grid grid-cols-2 gap-2 w-full max-w-[min(92vw,34dvh)] mb-1.5 lg:hidden shrink-0">
                <FaceVideoBox
                  testId="opponent-face-box-mobile"
                  stream={remoteStream}
                  videoEnabled={opponentMedia.video}
                  audioEnabled={opponentMedia.audio}
                  name={opponentProfile?.username ?? "Opponent"}
                />
                <FaceVideoBox
                  testId="self-face-box-mobile"
                  stream={localStream}
                  videoEnabled={isVideoOn}
                  audioEnabled={isAudioOn}
                  name={myProfile?.username ?? "You"}
                  mirrored
                  isSelf
                />
              </div>
            )}

          <div
            data-testid="board-column"
            data-face-boxes={showFaceBoxes ? "on" : "off"}
            data-rtc-state={rtcConnectionState}
            className={`flex flex-col items-center justify-start w-full relative shrink-0 transition-all duration-700 ${
              isInGame
                ? showFaceBoxes
                  ? 'max-w-[min(92vw,34dvh)] sm:max-w-[min(86vw,38dvh)] lg:w-[min(390px,calc(100dvh-140px))] lg:max-w-[min(390px,calc(100dvh-140px))] xl:w-[min(500px,calc(100dvh-140px))] xl:max-w-[min(500px,calc(100dvh-140px))] 2xl:w-[min(600px,calc(100dvh-140px))] 2xl:max-w-[min(600px,calc(100dvh-140px))] lg:mt-0'
                  : 'max-w-[min(92vw,42dvh)] sm:max-w-[min(88vw,46dvh)] lg:w-[min(660px,calc(100dvh-140px))] lg:max-w-[min(660px,calc(100dvh-140px))] lg:mx-auto lg:mt-0'
                : activePreviewVariant === "bughouse"
                  ? 'order-1 lg:order-2 max-w-[100%] sm:max-w-[95%] lg:w-[min(520px,calc(100%-204px))] lg:min-w-[400px] lg:mr-14 xl:mr-16 lg:mt-12 h-auto lg:h-[75vh] lg:max-h-[640px]'
                  : 'max-w-[100%] sm:max-w-[95%] lg:max-w-[70%] lg:min-w-[500px] lg:ml-auto lg:mr-16 lg:mt-12 h-[75vh] max-h-[640px]'
            }`}
          >
            
            <div className="w-full lg:w-auto flex justify-end lg:absolute lg:-top-2 lg:-right-[52px] flex-row lg:flex-col gap-2 sm:gap-3 z-50 mb-1.5 lg:mb-0 px-1 lg:px-0 items-center">
              <button
                onClick={() => setIsSettingsOpen(true)}
                className="p-2.5 rounded-full bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-all border border-[var(--border)] shadow-lg flex items-center justify-center"
                title="Settings"
              >
                <Settings className="w-5 h-5" />
              </button>
              <button
                onClick={() => setIsBoardFlipped((current) => !current)}
                className="p-2.5 rounded-full bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] transition-all border border-[var(--border)] shadow-lg flex items-center justify-center flex-col gap-[2px]"
                title="Flip Board"
              >
                <ArrowLeft className="w-[14px] h-[14px] -ml-1" />
                <ArrowLeft className="w-[14px] h-[14px] -mr-1 rotate-180" />
              </button>
              {isInGame && (
                <>
                  <button
                    type="button"
                    data-testid="toggle-camera-btn"
                    onClick={toggleVideo}
                    aria-pressed={isVideoOn}
                    className={`p-2.5 rounded-full transition-all border shadow-lg flex items-center justify-center ${
                      isVideoOn
                        ? "bg-[var(--cta-bg)] text-[var(--cta-text)] border-[var(--border-hover)] hover:bg-[var(--cta-hover)]"
                        : "bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-[var(--border)]"
                    }`}
                    title={isVideoOn ? "Turn Camera Off" : "Turn Camera On"}
                  >
                    {isVideoOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                  </button>
                  <button
                    type="button"
                    data-testid="toggle-mic-btn"
                    onClick={toggleAudio}
                    aria-pressed={isAudioOn}
                    className={`p-2.5 rounded-full transition-all border shadow-lg flex items-center justify-center ${
                      isAudioOn
                        ? "bg-[var(--cta-bg)] text-[var(--cta-text)] border-[var(--border-hover)] hover:bg-[var(--cta-hover)]"
                        : "bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border-[var(--border)]"
                    }`}
                    title={isAudioOn ? "Mute Mic" : "Turn Mic On"}
                  >
                    {isAudioOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
                  </button>
                </>
              )}
            </div>

            <div className={`w-full flex flex-col relative ${isInGame ? 'justify-start gap-0' : 'h-full justify-center gap-1.5'}`}>
              
              {/* Opponent Top Panel */}
              {isInGame && (
                <div className="w-full flex items-center justify-between bg-[var(--surface)] px-2.5 py-1.5 rounded-t-xl rounded-b-none border border-[var(--border)] border-b-0 animate-in fade-in slide-in-from-top-2 duration-500">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-[var(--skeleton)] border border-[var(--border)] flex items-center justify-center shrink-0">
                      <User className="w-4 h-4 text-[var(--text-secondary)]" />
                    </div>
                    <div className="flex flex-col">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-[13px] text-[var(--text-primary)] tracking-wide">
                          {opponentProfile?.username ?? "Opponent"}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)] font-semibold">{opponentProfile ? `(${opponentProfile.rating})` : ""}</span>
                        <PingIndicator
                          pingMs={opponentPingMs}
                          online={gameState.opponentOnline}
                          label={opponentProfile?.username ?? "Opponent"}
                          tooltipPlacement="bottom"
                          testId="opponent-ping-indicator"
                        />
                        {opponentMedia.audio && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--surface-alt)] text-[var(--text-primary)] border border-[var(--border)] text-[10px] font-semibold" title="Opponent microphone is live">
                            <Mic className="w-2.5 h-2.5" />
                          </span>
                        )}
                        {gameState.status === 'in_progress' && !gameState.opponentOnline && abandonTimer !== null && (
                          <span data-testid="abandon-countdown" className="ml-1 text-[10px] font-semibold text-[var(--text-secondary)] tabular-nums">
                            {abandonTimer > 0 ? `Auto-resign in ${abandonTimer}s` : "Auto-resigning..."}
                          </span>
                        )}
                        {gameState.status === 'in_progress' && gameState.opponentOnline && variantSnapshot.history.length < 2 && abortTimer !== null && (
                          <span data-testid="abort-countdown" className="ml-1 text-[10px] font-semibold text-[var(--text-muted)] tabular-nums">
                            {abortTimer > 0 ? `Abort in ${abortTimer}s` : "Aborting..."}
                          </span>
                        )}
                        {variantSnapshot.variant === "3check" && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                            Checks {variantSnapshot.checkCounts[isAmIWhite ? "b" : "w"]}/3
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {variantSnapshot.variant === "crazyhouse" && (
                      <div className="flex items-center gap-1" data-testid="opponent-crazyhouse-pocket">
                        {(["p", "n", "b", "r", "q"] as DropPieceSymbol[]).map((sym) => {
                          const oppSide = isAmIWhite ? "b" : "w";
                          const count = variantSnapshot.pockets[oppSide][sym] ?? 0;
                          if (count <= 0) return null;
                          return (
                            <div
                              key={sym}
                              className="relative w-7 h-7 rounded-md border bg-[var(--surface-alt)] border-[var(--border)] flex items-center justify-center opacity-85"
                              title={`Opponent reserve ${sym.toUpperCase()} (${count})`}
                            >
                              <span className="w-5 h-5 block">
                                {getPieceIcon(isAmIWhite ? sym : sym.toUpperCase(), pieceTheme)}
                              </span>
                              {count > 1 && (
                                <span className="absolute -top-1 -right-1 text-[9px] font-bold px-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] tabular-nums">
                                  {count}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className={`px-3 py-0.5 border rounded-lg font-mono tabular-nums font-bold text-[14px] shadow-inner w-[72px] text-center transition-colors ${
                      !isMyTurnFn() && gameState.status === "in_progress"
                        ? "bg-[var(--text-primary)] text-[var(--bg)] border-[var(--text-primary)]"
                        : "bg-[var(--bg-alt)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                    }`}>
                      {formatClock(opponentClock)}
                    </div>
                  </div>
                </div>
              )}

              {!isInGame && previewFrame && activePreviewVariant && (
                <VariantPreviewTopBar
                  variant={activePreviewVariant}
                  snapshot={previewFrame.snapshot}
                  label={previewFrame.label}
                  moveSan={previewFrame.moveSan}
                  moveNumber={previewFrame.moveNumber}
                  moverColor={previewFrame.moverColor}
                  pieceTheme={pieceTheme}
                />
              )}

              <div className="w-full aspect-square relative shrink-0">
                <BoardImage
                  src={BOARD_THEME_ASSETS[boardTheme] ?? `/boards/${boardTheme}.png`}
                  className="w-full h-full shadow-[0_15px_35px_rgba(0,0,0,0.15)] overflow-hidden border border-[var(--border)]"
                >
                  <div className="w-full h-full grid grid-cols-8 grid-rows-8 relative" onContextMenu={(e) => e.preventDefault()}>
                    {(gameState.status === 'finished' || gameState.status === 'abandoned' || gameState.status === 'aborted') && (
                      <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-[2px] transition-opacity duration-500">
                        <div className="bg-[var(--surface)]/96 border border-[var(--border)] shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-6 md:p-8 rounded-2xl flex flex-col items-center max-w-[85%] w-[340px] text-center transition-all duration-700 relative overflow-hidden">
                          <div className="w-16 h-16 rounded-full bg-[var(--surface-hover)] border border-[var(--border-subtle)] flex items-center justify-center mb-4 text-[#eab308] shadow-inner relative z-10">
                            <Crown className="w-8 h-8 drop-shadow-md" strokeWidth={2.5} />
                          </div>
                          <h2 className="text-2xl font-black text-[var(--text-primary)] tracking-wide mb-1 relative z-10">
                            {gameState.status === 'aborted'
                              ? "Aborted"
                              : gameState.winnerId
                                ? (gameState.winnerId === userId ? "You Won!" : "You Lost")
                                : "Draw"}
                          </h2>
                          <p className="text-[14px] text-[var(--text-secondary)] font-medium mb-8 relative z-10">
                            {getGameOverReasonLabel()}
                          </p>

                          <div className="flex flex-col gap-3 w-full relative z-10">
                            {rematchOfferReceived ? (
                              <div className="flex flex-col gap-2 w-full">
                                <div className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                                  Opponent wants to play again ({rematchOfferCountdown}s)
                                </div>
                                <div className="flex gap-2 w-full">
                                  <button
                                    onClick={async () => {
                                      const offerId = rematchOfferReceived.newMatchId;
                                      setRematchOfferReceived(null);
                                      const res = await joinFriendMatch(offerId);
                                      if (res && !res.success) {
                                        toast.error(res.message || "Could not join rematch.");
                                        return;
                                      }
                                      await sendRematchAccept(offerId);
                                      router.push(`/play/online?matchId=${offerId}&invite=1`);
                                    }}
                                    className="pointer-events-auto flex-1 py-3 font-bold rounded-xl bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] shadow-md transition-all tabular-nums"
                                  >
                                    Accept ({rematchOfferCountdown}s)
                                  </button>
                                  <button
                                    onClick={async () => {
                                      await sendRematchDecline(rematchOfferReceived.newMatchId);
                                    }}
                                    className="pointer-events-auto flex-1 py-3 font-bold rounded-xl bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] transition-all"
                                  >
                                    Decline
                                  </button>
                                </div>
                                <div className="h-1 w-full bg-[var(--surface-alt)] rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[var(--cta-bg)] transition-all duration-1000 linear"
                                    style={{ width: `${(rematchOfferCountdown / 10) * 100}%` }}
                                  />
                                </div>
                              </div>
                            ) : (
                              <button
                                onClick={async () => {
                                  if (rematchSent) return;
                                  rematchAbortedRef.current = false;
                                  setRematchSent(true);
                                  setRematchSentCountdown(10);
                                  const rematchPgn = gameState.initialFen
                                    ? `[Variant "From Position"]\n[FEN "${gameState.initialFen}"]\n[SetUp "1"]\n\n`
                                    : (gameState.variant && gameState.variant !== "standard" ? `[Variant "${gameState.variant}"]\n\n` : "");
                                  const res = await createFriendMatch(
                                    rematchPgn,
                                    gameState.timeControl || undefined,
                                    gameState.variant || undefined,
                                    gameState.initialFen || undefined,
                                    undefined,
                                    gameState.isRated,
                                    isAmIWhite ? "black" : "white"
                                  );
                                  if (rematchAbortedRef.current) {
                                    if (res.matchId) {
                                      cancelOpenMatch(res.matchId).catch(() => {});
                                    }
                                    return;
                                  }
                                  if ("error" in res && res.error) {
                                    setRematchSent(false);
                                    toast.error(res.message || "Cannot request play again right now.");
                                    return;
                                  }
                                  if (res.matchId) {
                                    myRematchMatchIdRef.current = res.matchId;
                                    await sendRematchOffer(res.matchId, userId || undefined);
                                    setRematchSentCountdown(10);
                                  }
                                }}
                                disabled={rematchSent}
                                className={`pointer-events-auto w-full py-[14px] font-bold rounded-xl shadow-[0_12px_28px_rgba(0,0,0,0.28)] transition-all duration-300 relative overflow-hidden group border border-[var(--border)] bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] ${
                                  rematchSent ? "opacity-75 cursor-not-allowed" : "hover:scale-[1.02]"
                                }`}
                              >
                                <span className="relative z-10 flex items-center justify-center gap-2 text-[var(--cta-text)]">
                                  <RotateCcw className={`w-[18px] h-[18px] ${rematchSent ? "animate-spin" : ""}`} strokeWidth={2.5} />
                                  {rematchSent ? `Waiting for opponent... (${rematchSentCountdown}s)` : "Play Again"}
                                </span>
                              </button>
                            )}
                            <button
                              onClick={async () => {
                                if (isSearchingNext) return;
                                setIsSearchingNext(true);
                                try {
                                  const pendingId = myRematchMatchIdRef.current;
                                  if (pendingId) {
                                    myRematchMatchIdRef.current = null;
                                    setRematchSent(false);
                                    await sendRematchCancel(pendingId).catch(() => {});
                                    await cancelOpenMatch(pendingId).catch(() => {});
                                  }
                                  const result = await findOrCreateMatch({
                                    timeControl: gameState.timeControl || selectedTimeControl,
                                    variant: gameState.variant || (selectedVariant === "custom" ? "standard" : selectedVariant),
                                    isRated: gameState.isRated,
                                    colorPref,
                                  });
                                  if (result.error === "needs_onboarding") {
                                    router.push("/onboarding");
                                  } else if (result.error === "self_in_game" && result.matchId) {
                                    toast.error("You are already in another active game.");
                                    router.push(`/play/online?matchId=${result.matchId}`);
                                  } else if (result.matchId) {
                                    router.push(`/play/online?matchId=${result.matchId}`);
                                  }
                                } catch (err) {
                                  console.error(err);
                                  toast.error("Failed to find next match.");
                                } finally {
                                  setIsSearchingNext(false);
                                }
                              }}
                              disabled={isSearchingNext}
                              className="pointer-events-auto w-full flex items-center justify-center gap-2 py-[12px] text-[14.5px] text-[var(--text-primary)] font-bold bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] rounded-xl transition-colors border border-[var(--border)] disabled:opacity-60"
                            >
                              <Zap className="w-4 h-4 text-[var(--cta-bg)]" />
                              {isSearchingNext ? "Finding Next Match..." : "Next Match"}
                            </button>
                            <button
                              onClick={handleAnalyzeGame}
                              className="pointer-events-auto w-full flex items-center justify-center gap-2 py-[12px] text-[14.5px] text-[var(--text-secondary)] font-bold hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] rounded-lg transition-colors border border-transparent hover:border-[var(--border)]"
                            >
                              <LineChart className="w-4 h-4" />
                              Analyze
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                    {(isBoardFlipped
                      ? [...(previewBoardState || boardState)].reverse().map(r => [...r].reverse())
                      : (previewBoardState || boardState)
                    ).map((row, visRowIndex) =>
                      row.map((pieceCode, visColIndex) => {
                        const logicalRow = isBoardFlipped ? 7 - visRowIndex : visRowIndex;
                        const logicalCol = isBoardFlipped ? 7 - visColIndex : visColIndex;
                        const square = toSquare(logicalRow, logicalCol);
                        
                        const isLightSquare = (logicalRow + logicalCol) % 2 === 0;
                        const isSelectedSquare = selectedSquare === square;
                        const isLegalTarget = onlinePreferences.showLegalMoves && legalTargets.includes(square);
                        const isLastMoveSquare = displayLastMove?.from === square || displayLastMove?.to === square;
                        const isDraggedSquare = draggedSquare === square;
                        const isDragOver = dragOverSquare === square;
                        const activeBoardSnap = !matchId && previewFrame ? previewFrame.snapshot : variantSnapshot;
                        const squarePieceObj = activeBoardSnap.chess.get(square);
                        const isKingInCheck = Boolean(
                          (matchId || previewFrame) &&
                          activeBoardSnap.inCheck &&
                          squarePieceObj?.type === "k" &&
                          squarePieceObj?.color === activeBoardSnap.turn
                        );
                        const isHillSquare =
                          activePreviewVariant === "kingOfTheHill" &&
                          (square === "d4" || square === "d5" || square === "e4" || square === "e5");
                        const isRacingFinishSquare =
                          activePreviewVariant === "racingKings" && square.endsWith("8");
                        const isAtomicBlastSquare = atomicPreviewBlastSquares.includes(square);
                        const isPreviewDropTarget = Boolean(
                          (activePreviewVariant === "crazyhouse" || activePreviewVariant === "bughouse") &&
                          previewFrame?.snapshot.lastMoveMeta &&
                          !previewFrame.snapshot.lastMoveMeta.from &&
                          previewFrame.snapshot.lastMoveMeta.to === square
                        );

                        let slideDx = 0;
                        let slideDy = 0;
                        let isSlidingPiece = false;
                        if (lastAnimatedMove) {
                          if (lastAnimatedMove.to === square) {
                            const fCoords = getSquareCoords(lastAnimatedMove.from, isBoardFlipped);
                            slideDx = (fCoords.visCol - visColIndex) * 100;
                            slideDy = (fCoords.visRow - visRowIndex) * 100;
                            isSlidingPiece = true;
                          } else if (lastAnimatedMove.rookTo === square && lastAnimatedMove.rookFrom) {
                            const rCoords = getSquareCoords(lastAnimatedMove.rookFrom, isBoardFlipped);
                            slideDx = (rCoords.visCol - visColIndex) * 100;
                            slideDy = (rCoords.visRow - visRowIndex) * 100;
                            isSlidingPiece = true;
                          }
                        }

                        return (
                          <div
                            key={square}
                            onClick={() => {
                              if (selectedVariant === "custom" && !matchId && customEditorPiece) {
                                try {
                                  const g = new Chess();
                                  g.load(customFen, { skipValidation: true });
                                  if (customEditorPiece === "erase") {
                                    g.remove(square);
                                  } else {
                                    g.put({ type: customEditorPiece.toLowerCase() as any, color: customEditorPiece === customEditorPiece.toUpperCase() ? 'w' : 'b' }, square);
                                  }
                                  setCustomFen(g.fen());
                                } catch (e) { console.error(e); }
                                return;
                              }
                              handleSquareClick(square);
                            }}
                            onDragOver={(e) => {
                              if (!draggedSquare) return;
                              e.preventDefault();
                              if (dragOverSquare !== square) setDragOverSquare(square);
                            }}
                            onDragLeave={() => {
                              if (dragOverSquare === square) setDragOverSquare(null);
                            }}
                            onDrop={(e) => handleDrop(e, square)}
                            className="relative flex items-center justify-center cursor-pointer"
                            onMouseDown={(e) => handleBoardMouseDown(e, square)}
                            onMouseUp={(e) => handleBoardMouseUp(e, square)}
                          >
                            {isDragOver && (
                              <div className="absolute inset-0 ring-[3px] ring-white/85 bg-white/15 z-20 pointer-events-none" />
                            )}
                            {isHillSquare && (
                              <div className="absolute inset-0 ring-1 ring-inset ring-amber-400/55 bg-amber-400/12 pointer-events-none z-[2]" />
                            )}
                            {isRacingFinishSquare && (
                              <div className="absolute inset-0 ring-1 ring-inset ring-emerald-400/45 bg-emerald-400/10 pointer-events-none z-[2]" />
                            )}
                            {isKingInCheck && (
                              <div className="absolute inset-0 bg-red-500/45 animate-pulse shadow-[inset_0_0_20px_rgba(239,68,68,0.75)] z-[5]" />
                            )}
                            {isAtomicBlastSquare && (
                              <div className="absolute inset-0 bg-red-500/30 ring-1 ring-inset ring-red-400/55 animate-pulse pointer-events-none z-[4]" />
                            )}
                            {isPreviewDropTarget && (
                              <div className="absolute inset-0 ring-2 ring-inset ring-[var(--cta-bg)] bg-[var(--cta-bg)]/20 pointer-events-none z-[4]" />
                            )}
                            {isLastMoveSquare && (
                              <div className="absolute inset-[4%] rounded-[4px] bg-amber-300/30" />
                            )}
                            {highlightedSquares.includes(square) && (
                              <div className="absolute inset-0 bg-red-400/40 z-[1]" />
                            )}
                            {isSelectedSquare && (
                              <div className="absolute inset-[6%] rounded-[4px] ring-[3px] ring-white/95 bg-white/12 z-[6] shadow-[0_0_14px_rgba(255,255,255,0.45)]" />
                            )}
                            {isLegalTarget && (
                              <div
                                className={
                                  pieceCode
                                    ? "absolute inset-[10%] rounded-full border-[6px] border-black/20 dark:border-white/40"
                                    : "absolute h-[25%] w-[25%] rounded-full bg-black/20 dark:bg-white/45 shadow-[0_0_10px_rgba(0,0,0,0.15)] dark:shadow-[0_0_10px_rgba(255,255,255,0.35)]"
                                }
                              />
                            )}

                            {visColIndex === 0 && (
                              <span className={`absolute top-0.5 left-1 text-[13px] font-[700] ${isLightSquare ? "text-[#b07b46]" : "text-[#e6ca9a]"} select-none`}>
                                {8 - logicalRow}
                              </span>
                            )}
                            {visRowIndex === 7 && (
                              <span className={`absolute bottom-0 right-1 text-[13px] font-[700] ${isLightSquare ? "text-[#b07b46]" : "text-[#e6ca9a]"} select-none`}>
                                {FILES[logicalCol]}
                              </span>
                            )}

                            <div
                              draggable={Boolean(pieceCode) && onlinePreferences.moveMethod !== "click"}
                              onDragStart={(e) => handleDragStart(e, square)}
                              onDragEnd={() => {
                                setDraggedSquare(null);
                                setDragOverSquare(null);
                              }}
                              className={`relative ${isSlidingPiece ? "z-30" : "z-10"} h-full w-full p-[2.75%] transition-opacity duration-150 ${isDraggedSquare ? "opacity-30" : "opacity-100"}`}
                            >
                              {pieceCode && (
                                <SlidingPiece
                                  dxPercent={slideDx}
                                  dyPercent={slideDy}
                                  slideKey={lastAnimatedMove?.key ?? 0}
                                >
                                  {getPieceIcon(pieceCode, pieceTheme)}
                                </SlidingPiece>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </BoardImage>

                {/* Setup Tools Overlay (only for Custom Variant) */}
                {selectedVariant === "custom" && !matchId && (
                  <div className="absolute top-[calc(100%+16px)] left-0 w-full bg-[var(--surface)] border border-[var(--border)] rounded-xl shadow-2xl z-50 overflow-hidden flex flex-col pointer-events-auto">
                    <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-alt)]">
                      <span className="text-[13px] font-bold text-[var(--text-primary)]">Setup Tools</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCustomEditorPiece((current) => current === "erase" ? null : "erase")}
                          className={`flex h-8 w-8 items-center justify-center rounded border transition-colors ${customEditorPiece === "erase" ? "border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg)]" : "border-[var(--border-subtle)] bg-[var(--surface-alt)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"}`}
                          title="Erase squares"
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")}
                          className="flex h-8 w-8 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--surface-alt)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                          title="Reset to standard"
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomFen("8/8/8/8/8/8/8/8 w - - 0 1")}
                          className="flex h-8 w-8 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--surface-alt)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                          title="Clear board"
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-6 sm:grid-cols-12 gap-1.5 p-2">
                      {["P", "N", "B", "R", "Q", "K", "p", "n", "b", "r", "q", "k"].map((pieceCode) => (
                        <button
                          key={pieceCode}
                          type="button"
                          onClick={() => setCustomEditorPiece((current) => current === pieceCode ? null : pieceCode)}
                          className={`aspect-square min-h-9 rounded border bg-[var(--surface-alt)] p-0.5 transition-colors hover:bg-[var(--surface-hover)] ${customEditorPiece === pieceCode ? "border-[var(--text-primary)] ring-1 ring-[var(--text-primary)]" : "border-[var(--border-subtle)]"}`}
                          title={`Place ${pieceCode}`}
                        >
                          {getPieceIcon(pieceCode, pieceTheme)}
                        </button>
                      ))}
                    </div>
                    <div className="p-2 border-t border-[var(--border-subtle)]">
                      <input
                        type="text"
                        value={customFen}
                        onChange={(e) => setCustomFen(e.target.value)}
                        placeholder="Paste FEN here"
                        className="w-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] rounded px-2 py-1.5 text-xs font-mono outline-none focus:border-[var(--cta-bg)]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Player Bottom Panel */}
              {isInGame && (
                <div className="w-full flex items-center justify-between bg-[var(--surface)] px-2.5 py-1.5 rounded-b-xl rounded-t-none border border-[var(--border)] border-t-0 animate-in fade-in slide-in-from-bottom-2 duration-500">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-b from-[var(--cta-bg)] to-[var(--cta-hover)] border border-[var(--border)] flex items-center justify-center shrink-0 shadow-inner">
                      <User className="w-4 h-4 text-[var(--cta-text)]" />
                    </div>
                    <div className="flex flex-col">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-[13px] text-[var(--text-primary)] tracking-wide">
                          {myProfile?.username ?? "You"}
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)] font-semibold">{myProfile ? `(${myProfile.rating})` : ""}</span>
                        <PingIndicator
                          pingMs={myPingMs}
                          online={true}
                          label={myProfile?.username ?? "You"}
                          tooltipPlacement="top"
                          testId="my-ping-indicator"
                        />
                        {isAudioOn && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[var(--surface-alt)] text-[var(--text-primary)] border border-[var(--border)] text-[10px] font-semibold" title="Your microphone is live">
                            <Mic className="w-2.5 h-2.5" />
                          </span>
                        )}
                        {variantSnapshot.variant === "3check" && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] text-[10px] font-bold text-[var(--text-secondary)] tabular-nums">
                            Checks {variantSnapshot.checkCounts[isAmIWhite ? "w" : "b"]}/3
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {variantSnapshot.variant === "crazyhouse" && (
                      <div className="flex items-center gap-1" data-testid="crazyhouse-pocket">
                        {(["p", "n", "b", "r", "q"] as DropPieceSymbol[]).map((sym) => {
                          const side = isAmIWhite ? "w" : "b";
                          const count = variantSnapshot.pockets[side][sym] ?? 0;
                          if (count <= 0) return null;
                          const isSelected = selectedDropPiece === sym;
                          return (
                            <button
                              key={sym}
                              type="button"
                              disabled={!isMyTurnFn()}
                              onClick={() => {
                                if (!isMyTurnFn()) return;
                                if (isSelected) {
                                  setSelectedDropPiece(null);
                                  setLegalTargets([]);
                                } else {
                                  setSelectedSquare(null);
                                  setSelectedDropPiece(sym);
                                  setLegalTargets(getVariantLegalDropSquares(variantSnapshot, sym));
                                }
                              }}
                              className={`relative w-7 h-7 rounded-md border flex items-center justify-center transition-colors ${
                                isSelected
                                  ? "bg-[var(--cta-bg)] border-[var(--border-hover)]"
                                  : "bg-[var(--surface-alt)] border-[var(--border)] hover:bg-[var(--surface-hover)]"
                              }`}
                              title={`Drop ${sym.toUpperCase()} (${count})`}
                            >
                              <span className="w-5 h-5 block">
                                {getPieceIcon(isAmIWhite ? sym.toUpperCase() : sym, pieceTheme)}
                              </span>
                              {count > 1 && (
                                <span className="absolute -top-1 -right-1 text-[9px] font-bold px-1 rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)] tabular-nums">
                                  {count}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className={`px-3 py-0.5 border rounded-lg font-mono tabular-nums font-bold text-[14px] shadow-inner w-[72px] text-center transition-colors ${
                      isMyTurnFn() && gameState.status === "in_progress"
                        ? "bg-[var(--text-primary)] text-[var(--bg)] border-[var(--text-primary)]"
                        : "bg-[var(--bg-alt)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                    }`}>
                      {formatClock(myClock)}
                    </div>
                  </div>
                </div>
              )}

            </div>
          </div>
          </div>
        </div>

        {/* Right Side: Panel */}
        <div className={`w-full bg-[var(--surface-alt)] lg:bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-xl flex flex-col transition-all duration-700 overflow-hidden ${isInGame ? 'flex-1 min-h-0 lg:flex-none lg:w-[360px] xl:w-[440px] 2xl:w-[500px] mt-0 lg:h-[calc(100dvh-2rem)] lg:max-h-[760px]' : 'shrink-0 lg:w-[650px] mt-4 lg:mt-0'}`}>
          
          {/* Header Tabs — lobby vs in-game */}
          <div className="flex border-b border-[var(--border)] bg-[var(--surface-alt)]">
            {!isInGame ? (
              <>
                <button 
                  onClick={() => setActiveTab("new_game")}
                  className={`flex-1 py-4 px-6 flex flex-col items-center justify-center transition-colors relative ${activeTab === "new_game" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                >
                  <Plus className="w-5 h-5 mb-1 opacity-80" />
                  <span className="text-xs font-semibold">New Game</span>
                  {activeTab === "new_game" && <div className="absolute bottom-0 left-0 w-full h-[3px] bg-[var(--text-primary)]"></div>}
                </button>
                <button 
                  onClick={() => setActiveTab("games")}
                  className={`flex-1 py-4 px-6 flex flex-col items-center justify-center transition-colors relative ${activeTab === "games" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                >
                  <LayoutGrid className="w-6 h-6 mb-1 opacity-80" />
                  <span className="text-xs font-semibold">Games</span>
                  {activeTab === "games" && <div className="absolute bottom-0 left-0 w-full h-[3px] bg-[var(--text-primary)]"></div>}
                </button>
                <button 
                  onClick={() => setActiveTab("players")}
                  className={`flex-1 py-4 px-6 flex flex-col items-center justify-center transition-colors relative ${activeTab === "players" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                >
                  <Users className="w-6 h-6 mb-1 opacity-80" />
                  <span className="text-xs font-semibold">Players</span>
                  {activeTab === "players" && <div className="absolute bottom-0 left-0 w-full h-[3px] bg-[var(--text-primary)]"></div>}
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setInGameTab("moves")}
                  className={`flex-1 py-4 px-6 flex flex-col items-center justify-center transition-colors relative ${inGameTab === "moves" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                >
                  <LayoutGrid className="w-6 h-6 mb-1 opacity-80" />
                  <span className="text-xs font-semibold">Moves</span>
                  {inGameTab === "moves" && <div className="absolute bottom-0 left-0 w-full h-[3px] bg-[var(--text-primary)]"></div>}
                </button>
                <button
                  onClick={() => {
                    setInGameTab("chat");
                    setUnreadChat(false);
                    lastSeenChatCountRef.current = chatMessages.length;
                  }}
                  className={`flex-1 py-3 px-2 flex flex-col items-center justify-center transition-colors relative ${inGameTab === "chat" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                >
                  <MessageSquare size={18} className="mb-1" />
                  <span className="text-xs font-semibold">Chat</span>
                  {inGameTab !== "chat" && (opponentChatRequested || unreadChat) && (
                    <span className="absolute top-2 right-4 flex h-2.5 w-2.5" aria-label="Unread chat notification">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
                    </span>
                  )}
                  {inGameTab === "chat" && <div className="absolute bottom-0 left-0 w-full h-[3px] bg-[var(--text-primary)]"></div>}
                </button>
                <button
                  onClick={() => setInGameTab("info")}
                  className={`flex-1 py-4 px-6 flex flex-col items-center justify-center transition-colors relative ${inGameTab === "info" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}
                >
                  <Info className="w-6 h-6 mb-1 opacity-80" />
                  <span className="text-xs font-semibold">Info</span>
                  {inGameTab === "info" && <div className="absolute bottom-0 left-0 w-full h-[3px] bg-[var(--text-primary)]"></div>}
                </button>
              </>
            )}
          </div>

          {/* Body Content */}
          <div className={`flex flex-col flex-1 min-h-0 bg-[var(--bg)] relative ${isInGame && inGameTab === "moves" ? 'p-0 overflow-hidden' : 'p-4 overflow-y-auto'}`}>
            {/* === IN-GAME PANELS === */}
            {isInGame && inGameTab === "moves" && (
              <div className="flex flex-col h-full">
                <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--surface-alt)] flex justify-between items-center text-[12px] text-[var(--text-secondary)]">
                  <span className="truncate">{getOpening(game.pgn())}</span>
                </div>
                <div className="flex-1 overflow-y-auto custom-scrollbar">
                  <div className="grid grid-cols-[28px_1fr_1fr] gap-x-1.5 gap-y-0.5 p-2">
                    {variantSnapshot.history.reduce((result: string[][], move: string, index: number) => {
                      if (index % 2 === 0) result.push([move]);
                      else result[result.length - 1].push(move);
                      return result;
                    }, []).map((pair: string[], idx: number) => (
                      <React.Fragment key={idx}>
                        <div className="text-[var(--text-muted)] font-mono tabular-nums text-xs flex items-center justify-end pr-1 py-1 opacity-60">{idx + 1}.</div>
                        <div className="px-2 py-1 rounded-md font-bold text-sm bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer hover:bg-[var(--surface-hover)] transition-colors flex items-center">{renderMove(pair[0], true)}</div>
                        {pair[1] ? (
                          <div className="px-2 py-1 rounded-md font-bold text-sm bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-primary)] cursor-pointer hover:bg-[var(--surface-hover)] transition-colors flex items-center">{renderMove(pair[1], false)}</div>
                        ) : <div />}
                      </React.Fragment>
                    ))}
                    {variantSnapshot.history.length === 0 && (
                      <div className="col-span-3 flex flex-col items-center justify-center py-12 text-[var(--text-muted)]">
                        <LayoutGrid className="w-8 h-8 mb-3 opacity-30" />
                        <p className="text-sm font-semibold">No moves yet</p>
                      </div>
                    )}
                    <div ref={movesEndRef} />
                  </div>
                </div>
                {/* Game Controls */}
                <div className="border-t border-[var(--border)] bg-[var(--surface-alt)] p-3 flex flex-col gap-2 mt-auto shrink-0">
                  <div className="flex items-center justify-center gap-2">
                    <button className="p-2 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"><SkipBack className="w-4 h-4" /></button>
                    <button className="p-2 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"><ChevronLeft className="w-4 h-4" /></button>
                    <button className="p-2 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"><ChevronRight className="w-4 h-4" /></button>
                    <button className="p-2 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)] opacity-50 cursor-not-allowed"><SkipForward className="w-4 h-4" /></button>
                  </div>
                  <div className="flex gap-2">
                    {gameState.status === 'in_progress' && (userId === gameState.whitePlayerId || userId === gameState.blackPlayerId) && (
                    <>
                      <button
                        onClick={() => {
                          if (drawOfferSent) return;
                          sendDrawOffer();
                          setDrawOfferSent(true);
                        }}
                        disabled={drawOfferSent}
                        className="flex flex-col items-center justify-center p-3 rounded-xl bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border)] transition-colors"
                      >
                        <Handshake size={20} className="mb-1" />
                        <span className="text-xs font-semibold">{drawOfferSent ? "Offer Sent" : "½ Draw"}</span>
                      </button>
                      <button
                        onClick={() => {
                          if (showResignConfirm) {
                            const opponentId = userId === gameState.whitePlayerId ? gameState.blackPlayerId : gameState.whitePlayerId;
                            playSound("game-end");
                            sendGameOver('finished', opponentId, 'by Resignation', game.pgn());
                            syncGameState(matchId!, game.pgn(), 'finished', opponentId);
                            setShowResignConfirm(false);
                          } else {
                            setShowResignConfirm(true);
                            setTimeout(() => setShowResignConfirm(false), 3000);
                          }
                        }}
                        className={`flex flex-col items-center justify-center p-3 rounded-xl border transition-colors ${
                          showResignConfirm 
                            ? "bg-red-500/20 text-red-500 border-red-500 hover:bg-red-500/30" 
                            : "bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] hover:text-red-500 border-[var(--border)]"
                        }`}
                      >
                        <Flag size={20} className="mb-1" />
                        <span className="text-xs font-semibold">{showResignConfirm ? "Sure?" : "Resign"}</span>
                      </button>
                    </>
                  )}
                  </div>
                </div>
              </div>
            )}
            {isInGame && inGameTab === "chat" && (
              <div className="flex flex-col h-full">
                {/* Chat not yet unlocked */}
                {!chatEnabled && !opponentChatRequested && !iChatRequested && (
                  <div className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center">
                    <MessageSquare className="w-10 h-10 text-[var(--text-muted)] opacity-40" />
                    <p className="text-[var(--text-secondary)] text-sm">Chat requires opponent approval.</p>
                    <button
                      onClick={handleRequestChat}
                      className="px-5 py-2 bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] rounded-xl font-bold text-sm transition-colors"
                    >Request Chat</button>
                  </div>
                )}
                {/* I requested, waiting */}
                {iChatRequested && (
                  <div className="flex flex-col items-center justify-center h-full gap-3 px-6 text-center">
                    <MessageSquare className="w-10 h-10 text-[var(--cta-bg)] opacity-60" />
                    <p className="text-[var(--text-secondary)] text-sm">Chat request sent. Waiting for opponent to accept...</p>
                  </div>
                )}
                {/* Opponent requested, I need to accept */}
                {opponentChatRequested && (
                  <div className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center">
                    <MessageSquare className="w-10 h-10 text-[var(--cta-bg)]" />
                    <p className="text-[var(--text-primary)] font-semibold text-sm">Opponent wants to chat</p>
                    <div className="flex gap-3">
                      <button onClick={handleAcceptChat} className="px-5 py-2 bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] rounded-xl font-bold text-sm transition-colors">Accept</button>
                      <button onClick={() => { sendChatStatus("disabled"); setChatStatus(matchId!, "disabled" as any); }} className="px-5 py-2 bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-secondary)] rounded-xl font-bold text-sm transition-colors">Decline</button>
                    </div>
                  </div>
                )}
                {/* Chat enabled — message list + input */}
                {chatEnabled && (
                  <>
                    <div className="flex-1 overflow-y-auto flex flex-col gap-2 px-3 py-3 min-h-0">
                      {chatMessages.length === 0 && (
                        <div className="flex flex-col items-center justify-center h-full gap-2 opacity-40">
                          <MessageSquare className="w-8 h-8" />
                          <p className="text-xs">No messages yet</p>
                        </div>
                      )}
                      {chatMessages.map((msg: any, i: number) => {
                        const isMe = msg.senderId === userId;
                        return (
                          <div key={i} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                            <div className={`max-w-[75%] px-3 py-1.5 rounded-2xl text-[13px] leading-snug ${
                              isMe
                                ? 'bg-[var(--cta-bg)] text-[var(--cta-text)] rounded-br-sm'
                                : 'bg-[var(--surface-alt)] text-[var(--text-primary)] border border-[var(--border)] rounded-bl-sm'
                            }`}>
                              {msg.text}
                            </div>
                          </div>
                        );
                      })}
                      <div ref={chatEndRef} />
                    </div>
                    <div className="border-t border-[var(--border)] px-3 py-2 flex gap-2">
                      <input
                        value={chatInput}
                        onChange={e => setChatInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handleSendChat()}
                        placeholder="Type a message…"
                        className="flex-1 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl px-3 py-1.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--cta-bg)] transition-colors"
                      />
                      <button
                        onClick={handleSendChat}
                        disabled={!chatInput.trim()}
                        className="px-3 py-1.5 bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] disabled:opacity-40 text-[var(--cta-text)] rounded-xl text-[13px] font-bold transition-colors"
                      >Send</button>
                    </div>
                  </>
                )}
              </div>
            )}
            {isInGame && inGameTab === "info" && (
              <div className="flex flex-col gap-4 p-2">
                <div className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4">
                  <h3 className="font-bold text-[var(--text-primary)] mb-3 text-sm">Match Info</h3>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between text-[var(--text-secondary)]"><span>Variant</span><span className="font-bold text-[var(--text-primary)] capitalize">{gameState.variant ?? selectedVariant}</span></div>
                    <div className="flex justify-between text-[var(--text-secondary)]"><span>Time Control</span><span className="font-bold text-[var(--text-primary)]">{gameState.timeControl ?? selectedTimeControl}</span></div>
                    <div className="flex justify-between text-[var(--text-secondary)]"><span>Rated</span><span className="font-bold text-[var(--text-primary)]">{gameState.isRated ? 'Yes' : 'No'}</span></div>
                  </div>
                </div>
                <button
                  onClick={() => router.push('/play/online')}
                  className="w-full py-3 bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl font-bold text-sm text-[var(--text-primary)] transition-colors"
                >Leave Match</button>
              </div>
            )}
            {/* === LOBBY PANELS === */}
            {!isInGame && activeTab === "games" && (
              <div className="flex-1 bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 mb-4 h-[calc(100vh-200px)] overflow-y-auto custom-scrollbar">
                <GamesHistory userId={userId} />
              </div>
            )}
            
            {!isInGame && activeTab === "new_game" && (
              <div className="flex flex-col lg:flex-row h-full gap-4">
                
                {/* Left Column: Match Info OR Time Controls & Play */}
                <div className="flex flex-col flex-1 lg:w-[400px]">
                  {matchId ? (
                    <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 mb-4 flex flex-col items-center justify-center flex-1">
                      <div className="w-16 h-16 rounded-full bg-[var(--cta-bg)] flex items-center justify-center mb-4">
                        <Handshake className="w-8 h-8 text-[var(--cta-text)]" />
                      </div>
                      <h2 className="text-xl font-bold text-[var(--text-primary)] mb-2">
                        {gameState.status === 'invite_only'
                          ? 'Waiting for Friend'
                          : gameState.status === 'waiting'
                            ? 'Finding Opponent'
                            : 'Match Connected'}
                      </h2>

                      {gameState.status === 'in_progress' && (
                        <div className="flex flex-col items-center justify-center w-full mb-6 gap-3">
                          <div className="flex w-full gap-3 mt-2">
                            <button 
                              onClick={() => {
                                if (drawOfferSent) return;
                                sendDrawOffer();
                                setDrawOfferSent(true);
                              }}
                              className="flex-1 py-3 bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl font-bold text-[var(--text-primary)] transition-colors disabled:opacity-50"
                              disabled={drawOfferSent}>
                              {drawOfferSent ? "Draw Offered" : "½ Draw"}
                            </button>
                            <button 
                              onClick={() => {
                                if (matchId) {
                                  const opponentId = userId === gameState.whitePlayerId ? gameState.blackPlayerId : gameState.whitePlayerId;
                                  sendGameOver('finished', opponentId, 'by Resignation', game.pgn());
                                  syncGameState(matchId, game.pgn(), 'finished', opponentId);
                                }
                              }}
                              className="flex-1 py-3 bg-[var(--error-bg)] hover:bg-[#dc2626] border border-[var(--error-border)] rounded-xl font-bold text-[var(--error-text)] hover:text-white transition-colors">
                              Resign
                            </button>
                          </div>
                        </div>
                      )}

                      {gameState.status === 'waiting' && (
                        <p className="text-sm text-[var(--text-secondary)] text-center mb-6 tabular-nums">
                          {gameState.timeControl ?? selectedTimeControl} · {gameState.variant ?? "standard"} · {gameState.isRated ? "Rated" : "Casual"}
                        </p>
                      )}
                      
                      <div className="w-full flex items-center justify-between p-4 bg-[var(--surface-alt)] rounded-lg border border-[var(--border)]">
                        <div className="flex items-center gap-3">
                          <div className={`w-3 h-3 rounded-full ${gameState.opponentOnline ? 'bg-[var(--text-primary)]' : 'bg-[var(--error-text)]'}`} />
                          <span className="text-sm font-semibold text-[var(--text-primary)]">
                            {gameState.status === 'invite_only' || gameState.status === 'waiting' 
                              ? 'Waiting for connection...' 
                              : (gameState.opponentOnline ? 'Opponent Connected' : `Opponent Disconnected${abandonTimer !== null ? ` (auto-resign in ${abandonTimer}s)` : ''}`)}
                          </span>
                        </div>
                        </div>

                      <button 
                        onClick={async () => {
                          if (matchId && (gameState.status === 'waiting' || gameState.status === 'invite_only')) {
                            await cancelOpenMatch(matchId).catch(console.error);
                          }
                          router.push("/play/online");
                        }}
                        className="mt-6 text-[var(--text-muted)] hover:text-[var(--text-primary)] font-semibold text-sm transition-colors"
                      >
                        {gameState.status === 'waiting' || gameState.status === 'invite_only' ? "Cancel Search" : "Leave Match"}
                      </button>
                    </div>
                  ) : (
                    <>
                      {activeSelfMatchId && (
                        <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 flex items-center justify-between gap-3">
                          <span className="text-xs font-semibold text-amber-500">
                            You already have an active game in progress.
                          </span>
                          <button
                            onClick={() => router.push(`/play/online?matchId=${activeSelfMatchId}`)}
                            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold shrink-0 transition-colors"
                          >
                            Rejoin
                          </button>
                        </div>
                      )}
                      {/* Time Controls Selector container */}
                  <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-4 mb-4">
                    
                    {/* Rated Toggle */}
                    <div className="flex flex-col mb-6">
                      <div className="flex justify-between items-center">
                        <span className="text-[var(--text-primary)] font-bold text-lg">Rated</span>
                        <button 
                          onClick={() => setIsRated(!isRated)}
                          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${isRated ? 'bg-[var(--cta-bg)]' : 'bg-gray-300 dark:bg-zinc-700'}`}
                        >
                          <span className={`inline-block h-4 w-4 transform rounded-full shadow-sm transition-transform ${isRated ? 'translate-x-6 bg-[var(--cta-text)]' : 'translate-x-1 bg-white'}`} />
                        </button>
                      </div>

                      {/* Rating Range Selection */}
                      {isRated && (
                        <div className="mt-4 flex flex-col transition-all duration-200">
                          <span className="text-xs font-semibold text-[var(--text-secondary)] mb-2">Rating Range</span>
                          <div className="flex items-center space-x-3">
                            <div className="relative flex-1">
                              <select
                                aria-label="Minimum rating offset"
                                value={ratingMinOffset === null ? "any" : String(ratingMinOffset)}
                                onChange={(e) => setRatingMinOffset(e.target.value === "any" ? null : parseInt(e.target.value, 10))}
                                className="w-full bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg px-3 py-2 outline-none appearance-none font-bold text-sm cursor-pointer transition-colors"
                              >
                                <option value="any">Any</option>
                                <option value="-25">-25</option>
                                <option value="-50">-50</option>
                                <option value="-100">-100</option>
                                <option value="-200">-200</option>
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" />
                            </div>
                            
                            <span className="text-[14px] font-bold font-mono tabular-nums text-[var(--text-primary)] px-1">{myProfile?.rating ?? 1200}</span>
                            
                            <div className="relative flex-1">
                              <select
                                aria-label="Maximum rating offset"
                                value={ratingMaxOffset === null ? "any" : String(ratingMaxOffset)}
                                onChange={(e) => setRatingMaxOffset(e.target.value === "any" ? null : parseInt(e.target.value, 10))}
                                className="w-full bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] rounded-lg px-3 py-2 outline-none appearance-none font-bold text-sm cursor-pointer transition-colors"
                              >
                                <option value="any">Any</option>
                                <option value="25">+25</option>
                                <option value="50">+50</option>
                                <option value="100">+100</option>
                                <option value="200">+200</option>
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)] pointer-events-none" />
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Play As Color Preference */}
                      <div className="mt-4 flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-[var(--text-secondary)]">Play As</span>
                        <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] p-0.5">
                          {(["random", "white", "black"] as const).map((pref) => (
                            <button
                              key={pref}
                              type="button"
                              onClick={() => setColorPref(pref)}
                              className={`px-2.5 py-1 rounded-md text-xs font-semibold capitalize transition-colors ${
                                colorPref === pref
                                  ? "bg-[var(--cta-bg)] text-[var(--cta-text)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {pref}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Categories */}
                    <div className="space-y-6">
                      {TIME_CONTROLS.map((category) => {
                        const Icon = category.icon;
                        const visibleItems = category.items.filter(item => showMoreControls || !item.expandedOnly);
                        
                        return (
                          <div key={category.category} className="flex flex-col">
                            <div className="flex items-center space-x-2 mb-3">
                              <Icon className={`w-4 h-4 ${category.iconColor}`} />
                              <span className="text-[var(--text-primary)] font-bold text-sm tracking-wide">{category.category}</span>
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                              {visibleItems.map(item => (
                                <button
                                  key={item.id}
                                  onClick={() => setSelectedTimeControl(item.id)}
                                  className={`py-3 px-1 rounded-lg text-sm font-semibold transition-all border ${
                                    selectedTimeControl === item.id 
                                      ? 'bg-[var(--surface-hover)] text-[var(--text-primary)] border-[var(--cta-bg)] shadow-[0_0_0_1px_var(--cta-bg)]' 
                                      : 'bg-[var(--surface-alt)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
                                  }`}
                                >
                                  {item.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* More Time Controls Toggle */}
                    <div className="mt-5 pt-4 flex justify-center">
                      <button 
                        onClick={() => setShowMoreControls(!showMoreControls)}
                        className="flex items-center space-x-1 text-[13px] font-bold text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        <span>{showMoreControls ? "Less Time Controls" : "More Time Controls"}</span>
                        {showMoreControls ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Primary Action */}
                  <button 
                    onClick={async () => {
                      if (!userId) return router.push("/login");
                      try {
                        setIsSearching(true);
                        if (selectedVariant === "bughouse") {
                          const bh = await findOrCreateBughouseMatch({
                            timeControl: selectedTimeControl,
                            isRated,
                          });
                          if ("error" in bh && bh.error === "needs_onboarding") {
                            router.push("/onboarding");
                          } else if ("error" in bh && bh.error === "self_in_game") {
                            toast.error(bh.message || "You are already in another active game.", {
                              action: {
                                label: "Rejoin",
                                onClick: () =>
                                  router.push(
                                    "bughouseId" in bh && bh.bughouseId
                                      ? `/play/online?bughouseId=${bh.bughouseId}`
                                      : `/play/online?matchId=${(bh as any).matchId}`
                                  ),
                              },
                            });
                          } else if ("bughouseId" in bh && bh.bughouseId) {
                            router.push(`/play/online?bughouseId=${bh.bughouseId}`);
                          }
                          return;
                        }
                        const result = await findOrCreateMatch({
                          timeControl: selectedTimeControl,
                          variant: selectedVariant === "custom" ? "standard" : selectedVariant,
                          isRated,
                          ratingMin: isRated ? ratingMinOffset : null,
                          ratingMax: isRated ? ratingMaxOffset : null,
                          colorPref,
                        });
                        if (result.error === "needs_onboarding") {
                          router.push("/onboarding");
                        } else if (result.error === "self_in_game" && result.matchId) {
                          toast.error("You are already in another active game.", {
                            action: {
                              label: "Rejoin",
                              onClick: () => router.push(`/play/online?matchId=${result.matchId}`),
                            },
                          });
                        } else if (result.matchId) {
                          router.push(`/play/online?matchId=${result.matchId}`);
                        }
                      } catch (err) {
                        console.error(err);
                      } finally {
                        setIsSearching(false);
                      }
                    }}
                    disabled={isSearching || !!matchId}
                    className={`w-full text-[22px] font-extrabold py-3.5 rounded-xl transition-all tracking-wide ${isSearching || matchId ? 'bg-[var(--surface-hover)] text-[var(--text-muted)] border border-[var(--border)] cursor-not-allowed' : 'bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] shadow-md hover:shadow-lg active:scale-[0.99]'}`}
                  >
                    {isSearching ? "Searching..." : matchId ? "In Game" : "Play"}
                  </button>

                  {/* Secondary Actions */}
                  <div className="flex flex-col space-y-3 mt-6">
                    <button 
                      onClick={() => setActiveTab("players")}
                      disabled={!!matchId}
                      className="w-full bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl py-4 flex items-center justify-center space-x-3 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Handshake className="w-5 h-5 text-[#D4A373] dark:text-[#E6B981]" />
                      <span className="text-lg font-bold text-[var(--text-primary)]">Play a Friend</span>
                    </button>
                    
                    <Link href="/play/computer" className="w-full bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] rounded-xl py-4 flex items-center justify-center space-x-3 transition-colors shadow-sm">
                      <Bot className="w-5 h-5 text-[var(--text-muted)]" />
                      <span className="text-lg font-bold text-[var(--text-primary)]">Play Bots</span>
                    </Link>
                  </div>
                    </>
                  )}
                </div>

                {/* Right Column: Custom Challenges */}
                {!matchId && (
                  <div className="flex flex-col lg:w-[280px]">
                  <div className="flex flex-col bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl shadow-sm z-10 h-full">
                    <div className="w-full py-4 flex items-center justify-center gap-2 border-b border-[var(--border)] px-4">
                      <Settings className="w-5 h-5 text-[var(--text-muted)]" />
                      <span className="text-lg font-bold text-[var(--text-primary)]">Custom Challenge</span>
                    </div>
                    
                    <div className="p-2 flex flex-col gap-1 bg-[var(--surface)] rounded-b-xl flex-1">
                      <div
                        className="w-full"
                        onMouseEnter={() => setPreviewVariant("standard")}
                        onMouseLeave={() => setPreviewVariant(null)}
                      >
                        <button 
                          onClick={() => setSelectedVariant("standard")}
                          className={`w-full text-left px-4 py-3 rounded-lg hover:bg-[var(--surface-hover)] transition-colors flex items-center group ${selectedVariant === "standard" ? "bg-[var(--surface-hover)]" : ""}`}
                        >
                          <div 
                            className="w-5 h-5 mr-3 shrink-0 opacity-90 group-hover:opacity-100 transition-opacity" 
                            style={{
                              WebkitMaskImage: `url('/custom games/standard.svg')`,
                              WebkitMaskSize: 'contain',
                              WebkitMaskRepeat: 'no-repeat',
                              WebkitMaskPosition: 'center',
                              backgroundColor: VARIANT_ICONS.standard.color
                            }}
                          />
                          <span className={`text-[15px] font-semibold transition-colors ${selectedVariant === "standard" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]"}`}>
                            Standard
                          </span>
                        </button>
                      </div>
                      
                      {VARIANTS.map(variant => {
                        const iconData = VARIANT_ICONS[variant.id] || VARIANT_ICONS.standard;
                        return (
                        <div 
                          key={variant.id}
                          className="w-full relative"
                          onMouseEnter={() => { if (!variant.disabled) setPreviewVariant(variant.id); }}
                          onMouseLeave={() => setPreviewVariant(null)}
                        >
                          <Tooltip content={variant.desc}>
                            <button 
                              type="button"
                              disabled={variant.disabled}
                              onClick={() => { if (!variant.disabled) setSelectedVariant(variant.id); }}
                              className={`w-full text-left px-4 py-3 rounded-lg transition-colors flex items-center group ${
                                variant.disabled
                                  ? "opacity-45 cursor-not-allowed"
                                  : `hover:bg-[var(--surface-hover)] ${selectedVariant === variant.id ? "bg-[var(--surface-hover)]" : ""}`
                              }`}
                            >
                              {iconData.Icon ? (
                                <iconData.Icon 
                                  className="w-5 h-5 mr-3 shrink-0 opacity-90 group-hover:opacity-100 transition-opacity" 
                                  style={{ color: iconData.color }} 
                                />
                              ) : (
                                <div 
                                  className="w-5 h-5 mr-3 shrink-0 opacity-90 group-hover:opacity-100 transition-opacity" 
                                  style={{
                                    WebkitMaskImage: `url('/custom games/${iconData.file}')`,
                                    WebkitMaskSize: 'contain',
                                    WebkitMaskRepeat: 'no-repeat',
                                    WebkitMaskPosition: 'center',
                                    backgroundColor: iconData.color
                                  }}
                                />
                              )}
                              <span className={`text-[15px] font-semibold transition-colors ${selectedVariant === variant.id || previewVariant === variant.id ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]"}`}>
                                {variant.label}
                              </span>
                              {variant.badge && (
                                <span className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded border border-[var(--border)] text-[var(--text-muted)]">
                                  {variant.badge}
                                </span>
                              )}
                            </button>
                          </Tooltip>
                        </div>
                      )})}
                    </div>
                  </div>
                </div>
                )}

              </div>
            )}
            {!isInGame && activeTab === "players" && (
              <PlayersTab 
                currentUserId={userId}
                initialSocialData={socialSnapshot}
                onSocialDataLoaded={setSocialSnapshot}
                onInviteFriend={async (friend) => {
                  try {
                    let initialPgn = "";
                    let initialFenVal = selectedVariant === "custom" ? customFen : undefined;
                    if (selectedVariant === "chess960") {
                      initialFenVal = `${generateChess960BackRank()} w KQkq - 0 1`;
                      initialPgn = `[Variant "chess960"]\n[FEN "${initialFenVal}"]\n[SetUp "1"]\n\n`;
                    } else if (selectedVariant === "custom") {
                      initialPgn = `[Variant "From Position"]\n[FEN "${customFen}"]\n[SetUp "1"]\n\n`;
                    } else if (selectedVariant !== "standard") {
                      initialPgn = `[Variant "${selectedVariant}"]\n\n`;
                    }

                    // Create an invite-only match (checking if self or friend is already in another game)
                    const { createFriendMatch } = await import('@/app/actions/match');
                    const result = await createFriendMatch(
                      initialPgn,
                      selectedTimeControl,
                      selectedVariant,
                      initialFenVal,
                      friend.id,
                      isRated,
                      colorPref
                    );

                    if ("error" in result && result.error) {
                      if (result.error === "opponent_in_game") {
                        toast.error(`${friend.username} is already in another game.`);
                      } else if (result.error === "self_in_game" && result.activeMatchId) {
                        toast.error("You are already in another active game.", {
                          action: {
                            label: "Rejoin",
                            onClick: () => router.push(`/play/online?matchId=${result.activeMatchId}`),
                          },
                        });
                      } else {
                        toast.error(result.message || "Could not create invite.");
                      }
                      return;
                    }
                    
                    const supabase = createSupabaseBrowserClient();
                    const senderProfile = myProfile ?? (await supabase.from('profiles').select('username, rating').eq('id', userId).single()).data;

                    if (senderProfile && result.matchId) {
                      const channel = supabase.channel(`invites:${friend.id}`);
                      channel.subscribe(async (status: any) => {
                        if (status === 'SUBSCRIBED') {
                          await channel.send({
                            type: 'broadcast',
                            event: 'game_invite',
                            payload: {
                              inviterId: userId,
                              inviterUsername: senderProfile.username,
                              inviterRating: Math.round(senderProfile.rating),
                              matchId: result.matchId,
                              timeControl: selectedTimeControl,
                              variant: selectedVariant
                            }
                          });
                          supabase.removeChannel(channel);
                        }
                      });
                    }
                    
                    // Redirect myself to the match
                    if (result.matchId) {
                      router.push(`/play/online?matchId=${result.matchId}`);
                    }
                  } catch (err) {
                    console.error("Failed to invite friend", err);
                    toast.error("Failed to invite friend.");
                  }
                }} 
              />
            )}
          </div>
          
        </div>
      </div>
        </main>
      )}

      {/* Settings Modal Component */}
      {isSettingsOpen && (
        <SettingsModalLayout
          open={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          activeTabId={activeSettingsModalTab}
          onTabChange={setActiveSettingsModalTab}
          loading={false}
          error={null}
          tabs={[
            {
              id: "board",
              icon: <LayoutGrid className="w-[18px] h-[18px]" />,
              label: "Board & Pieces",
              title: "Board & Pieces",
              description: "Customize the look and feel of your chess set.",
              content: (
                <BoardPiecesSettingsTab
                  activeSettingsTab={activeSettingsTab}
                  setActiveSettingsTab={setActiveSettingsTab}
                  boardTheme={boardTheme}
                  pieceTheme={pieceTheme}
                  boardThemes={AVAILABLE_BOARD_THEMES}
                  pieceThemes={AVAILABLE_PIECE_THEMES}
                  boardAssets={BOARD_THEME_ASSETS}
                  pieceAssets={PIECE_THEME_ASSETS}
                  soundEnabled={soundEnabled}
                  onBoardThemeChange={handleBoardThemeChange}
                  onPieceThemeChange={handlePieceThemeChange}
                  onSoundEnabledChange={handleSoundEnabledChange}
                  onPreviewSound={() => {}}
                  boardPreviewNode={
                    <div className="w-full aspect-square relative shadow-xl rounded-sm overflow-hidden border border-[var(--border)]">
                      <BoardImage src={BOARD_THEME_ASSETS[boardTheme] ?? `/boards/${boardTheme}.png`} className="w-full h-full">
                        <div className="w-full h-full grid grid-cols-3 grid-rows-3 relative">
                          {Array.from({ length: 9 }).map((_, i) => {
                            const row = Math.floor(i / 3);
                            const col = i % 3;

                            let piece = null;
                            if (row === 0 && col === 0) piece = "bb";
                            if (row === 0 && col === 1) piece = "bq";
                            if (row === 0 && col === 2) piece = "bp";

                            if (row === 2 && col === 0) piece = "wn";
                            if (row === 2 && col === 1) piece = "wk";
                            if (row === 2 && col === 2) piece = "wr";

                            const isLightSquare = (row + col) % 2 === 0;

                            return (
                              <div key={i} className="flex items-center justify-center relative p-1 md:p-2">
                                {col === 0 && (
                                  <span className={`absolute top-1 left-1.5 text-[14px] font-bold ${isLightSquare ? "text-[#b07b46]" : "text-[#e6ca9a]"} select-none`}>
                                    {8 - row}
                                  </span>
                                )}
                                {piece && (
                                  <PieceImage
                                    src={`${PIECE_THEME_ASSETS[pieceTheme] ?? `/pieces/${pieceTheme}/150`}/${piece}.png`}
                                    alt={piece}
                                    className="w-full h-full object-contain drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] flex items-center justify-center"
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </BoardImage>
                    </div>
                  }
                />
              ),
            },
            {
              id: "game",
              icon: <Gamepad2 className="w-[18px] h-[18px]" />,
              label: "Game Settings",
              title: "Game Behavior",
              description: "Configure how the game reacts to your inputs.",
              content: (
                <div className="px-5 md:px-8 pb-5 md:pb-8 pt-2">
                  <div className="space-y-[1px] bg-[var(--border)] border border-[var(--border)] rounded-sm overflow-hidden">
                    <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg)] hover:bg-[var(--surface)] transition-colors">
                      <span className="text-[14px] text-[var(--text-primary)]">Move Method</span>
                      <select
                        value={onlinePreferences.moveMethod}
                        onChange={(event) => updateOnlinePreferences({ moveMethod: event.target.value as typeof onlinePreferences.moveMethod })}
                        className="bg-[var(--surface-alt)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] rounded px-3 py-1.5"
                      >
                        <option value="drag">Drag only</option>
                        <option value="click">Click only</option>
                        <option value="both">Both</option>
                      </select>
                    </div>
                    <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg)] hover:bg-[var(--surface)] transition-colors">
                      <span className="text-[14px] text-[var(--text-primary)]">Show Legal Moves</span>
                      <input type="checkbox" checked={onlinePreferences.showLegalMoves} onChange={(event) => updateOnlinePreferences({ showLegalMoves: event.target.checked })} />
                    </div>
                    <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg)] hover:bg-[var(--surface)] transition-colors">
                      <span className="text-[14px] text-[var(--text-primary)]">Enable Premove</span>
                      <input type="checkbox" checked={onlinePreferences.premoveEnabled} onChange={(event) => updateOnlinePreferences({ premoveEnabled: event.target.checked })} />
                    </div>
                    <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg)] hover:bg-[var(--surface)] transition-colors">
                      <span className="text-[14px] text-[var(--text-primary)]">Premove Mode</span>
                      <select
                        value={onlinePreferences.premoveMode}
                        onChange={(event) => updateOnlinePreferences({ premoveMode: event.target.value as typeof onlinePreferences.premoveMode })}
                        className="bg-[var(--surface-alt)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] rounded px-3 py-1.5 focus:outline-none focus:border-[var(--border-hover)] w-full md:w-auto md:min-w-[160px] cursor-pointer appearance-none bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMiIgaGVpZ2h0PSIxMiIgZmlsbD0ibm9uZSIgdmlld0JveD0iMCAwIDI0IDI0IiBzdHJva2U9IiM5OTkiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cG9seWxpbmUgcG9pbnRzPSI2IDkgMTIgMTggOSI+PC9wb2x5bGluZT48L3N2Zz4=')] bg-no-repeat bg-[center_right_0.5rem]"
                      >
                        <option value="single">Single premove</option>
                        <option value="multiple">Multiple premoves</option>
                      </select>
                    </div>
                    <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg)] hover:bg-[var(--surface)] transition-colors">
                      <span className="text-[14px] text-[var(--text-primary)]">Auto Queen</span>
                      <input type="checkbox" checked={onlinePreferences.autoQueen} onChange={(event) => updateOnlinePreferences({ autoQueen: event.target.checked })} />
                    </div>
                    <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg)] hover:bg-[var(--surface)] transition-colors">
                      <span className="text-[14px] text-[var(--text-primary)]">Low Time Warning</span>
                      <input type="checkbox" checked={onlinePreferences.lowTimeWarning} onChange={(event) => updateOnlinePreferences({ lowTimeWarning: event.target.checked })} />
                    </div>
                  </div>
                </div>
              ),
            },
            {
              id: "audio",
              icon: <Volume2 className="w-[18px] h-[18px]" />,
              label: "Audio",
              title: "Sound Preferences",
              description: "Adjust volume and audio cues.",
              content: (
                <div className="flex flex-col gap-6 text-[var(--text-primary)] px-8 py-6">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <label className="text-sm font-medium">Master Volume</label>
                      <span className="text-sm text-[var(--text-muted)] font-mono">{onlinePreferences.masterVolume}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={onlinePreferences.masterVolume}
                      onChange={(e) => {
                        updateOnlinePreferences({ masterVolume: parseInt(e.target.value) });
                        if (typeof playSound === 'function') {
                          playSound('move-self');
                        }
                      }}
                      className="w-full accent-[var(--brand)]"
                    />
                  </div>
                </div>
              ),
            }
          ]}
        />
      )}

      {/* Draw Request Popup */}
      {drawOfferReceived && !ignoreDrawOffers && (
        <div className="fixed bottom-6 right-6 bg-[var(--surface)] border border-[var(--border)] rounded-xl shadow-2xl p-5 w-80 z-50 animate-in fade-in slide-in-from-bottom-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-[var(--cta-bg)]/20 text-[var(--cta-bg)] flex items-center justify-center">
              <Handshake size={20} />
            </div>
            <div>
              <h3 className="font-bold text-[var(--text-primary)]">Draw Offer</h3>
              <p className="text-sm text-[var(--text-secondary)]">Opponent offered a draw</p>
            </div>
          </div>
          <div className="flex gap-2 mb-3">
            <button 
              onClick={async () => {
                sendGameOver('finished', null, 'by Agreement', game.pgn());
                setDrawOfferReceived(false);
                await syncGameState(matchId!, game.pgn(), 'finished', null);
              }} 
              className="flex-1 py-2 bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] rounded-lg font-bold text-sm transition-colors"
            >
              Accept
            </button>
            <button 
              onClick={() => { declineDrawOffer(); }} 
              className="flex-1 py-2 bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg font-bold text-sm transition-colors"
            >
              Decline
            </button>
          </div>
          <button 
            onClick={() => { setIgnoreDrawOffers(true); declineDrawOffer(); }} 
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] w-full text-center transition-colors hover:underline"
          >
            Ignore future requests
          </button>
        </div>
      )}

    </>
  );
}
