"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { type Square } from "chess.js";
import {
  Users,
  Crown,
  Flag,
  MessageSquare,
  LayoutGrid,
  Info,
  Copy,
  Check,
  User,
  ArrowLeft,
  Settings,
  Swords,
  RotateCcw,
} from "lucide-react";
import themeManifest from "@/data/themeManifest.json";
import { useRealtimeBughouse } from "@/hooks/useRealtimeBughouse";
import {
  joinBughouseById,
  leaveBughouseQueue,
  commitBughouseMove,
  syncBughouseGameOver,
  findOrCreateBughouseMatch,
} from "@/app/actions/bughouse";
import {
  replayVariantGame,
  applyVariantMove,
  getVariantLegalMoves,
  getVariantLegalDropSquares,
  buildVariantPgn,
  type DropPieceSymbol,
} from "@/lib/chess/variants";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { PingIndicator } from "@/components/play/PingIndicator";
import { PartnerBoardMini } from "@/components/play/PartnerBoardMini";
import { toast } from "sonner";

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const BOARD_THEME_ASSETS = themeManifest.boardAssets as Record<string, string>;
const PIECE_THEME_ASSETS = themeManifest.pieceAssets as Record<string, string>;

const toSquare = (rowIndex: number, colIndex: number) =>
  `${FILES[colIndex]}${8 - rowIndex}` as Square;

function PieceImg({ code, pieceTheme }: { code: string; pieceTheme: string }) {
  const isUpper = code === code.toUpperCase();
  const fileName = `${isUpper ? "w" : "b"}${code.toUpperCase()}`;
  return (
    <img
      src={`${PIECE_THEME_ASSETS[pieceTheme] ?? `/pieces/${pieceTheme}/150`}/${fileName}.png`}
      alt={code}
      draggable={false}
      className="w-full h-full scale-[1.03] object-contain select-none pointer-events-none drop-shadow-[0_6px_8px_rgba(0,0,0,0.55)]"
    />
  );
}

interface PlayerProfileBrief {
  id: string;
  username: string;
  rating: number;
}

interface BughouseArenaProps {
  bughouseId: string;
  userId: string | null;
  boardTheme: string;
  pieceTheme: string;
  playSound: (name: string) => void;
  onOpenSettings: () => void;
}

export function BughouseArena({
  bughouseId,
  userId,
  boardTheme,
  pieceTheme,
  playSound,
  onOpenSettings,
}: BughouseArenaProps) {
  const router = useRouter();
  const supabase = createSupabaseBrowserClient();

  const {
    roomState,
    onlineUserIds,
    chatMessages,
    myPingMs,
    isLoading,
    sendBughouseMove,
    sendBughouseGameOver,
    sendBughouseChat,
    refreshRoom,
  } = useRealtimeBughouse(bughouseId, userId);

  const [profiles, setProfiles] = useState<Record<string, PlayerProfileBrief>>({});
  const [rightTab, setRightTab] = useState<"partner" | "chat" | "teams">("partner");
  const [chatScope, setChatScope] = useState<"team" | "all">("team");
  const [chatInput, setChatInput] = useState("");
  const [unreadChat, setUnreadChat] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isBoardFlipped, setIsBoardFlipped] = useState(false);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [selectedDropPiece, setSelectedDropPiece] = useState<DropPieceSymbol | null>(null);
  const [legalTargets, setLegalTargets] = useState<Square[]>([]);
  const [showResignConfirm, setShowResignConfirm] = useState(false);
  const [isRequeuing, setIsRequeuing] = useState(false);

  const lastSeenChatCountRef = useRef(0);
  const autoJoinedRef = useRef<string | null>(null);
  const gameOverPlayedRef = useRef(false);
  const timeoutHandledRef = useRef(false);

  // Auto-join open waiting room if visitor opens an invite link directly
  useEffect(() => {
    if (!userId || !bughouseId || isLoading) return;
    if (roomState.status !== "waiting") return;
    const isSeated =
      userId === roomState.playerA1 ||
      userId === roomState.playerB1 ||
      userId === roomState.playerA2 ||
      userId === roomState.playerB2;
    if (!isSeated && autoJoinedRef.current !== bughouseId) {
      autoJoinedRef.current = bughouseId;
      joinBughouseById(bughouseId).then(res => {
        if ("error" in res && res.error) {
          toast.error(res.message || "Could not join Bughouse room.");
        } else {
          refreshRoom();
        }
      });
    }
  }, [
    userId,
    bughouseId,
    isLoading,
    roomState.status,
    roomState.playerA1,
    roomState.playerB1,
    roomState.playerA2,
    roomState.playerB2,
    refreshRoom,
  ]);

  // Expose active game flag cleanly to GlobalInviteListener and FloatingMessages
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (roomState.status === "in_progress") {
      (window as any).__chessifyActiveMatchId = bughouseId;
    } else if ((window as any).__chessifyActiveMatchId === bughouseId) {
      (window as any).__chessifyActiveMatchId = null;
    }
    window.dispatchEvent(new CustomEvent("chessify:match-active"));
    return () => {
      if ((window as any).__chessifyActiveMatchId === bughouseId) {
        (window as any).__chessifyActiveMatchId = null;
        window.dispatchEvent(new CustomEvent("chessify:match-active"));
      }
    };
  }, [bughouseId, roomState.status]);

  // Lock page viewport scroll while live inside 2v2 match
  useEffect(() => {
    if (roomState.status === "waiting") return;
    const prevHtml = document.documentElement.style.overflow;
    const prevBody = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtml;
      document.body.style.overflow = prevBody;
    };
  }, [roomState.status]);

  // Fetch all seated player profiles
  useEffect(() => {
    const ids = [
      roomState.playerA1,
      roomState.playerB1,
      roomState.playerA2,
      roomState.playerB2,
    ].filter(Boolean) as string[];
    const missing = ids.filter(id => !profiles[id]);
    if (missing.length === 0) return;

    supabase
      .from("profiles")
      .select("id, username, rating")
      .in("id", missing)
      .then(({ data }: any) => {
        if (!data) return;
        setProfiles(prev => {
          const next = { ...prev };
          for (const row of data) {
            next[row.id] = {
              id: row.id,
              username: row.username,
              rating: Math.round(row.rating),
            };
          }
          return next;
        });
      });
  }, [
    roomState.playerA1,
    roomState.playerB1,
    roomState.playerA2,
    roomState.playerB2,
    profiles,
    supabase,
  ]);

  // Determine seat, board, color, team, and partner
  const seatMeta = useMemo(() => {
    if (userId && userId === roomState.playerA1) {
      return {
        team: "A" as const,
        boardNum: 1 as const,
        myColor: "w" as const,
        partnerId: roomState.playerA2,
        myOpponentId: roomState.playerB1,
        partnerOpponentId: roomState.playerB2,
        partnerIsWhite: false,
      };
    }
    if (userId && userId === roomState.playerB1) {
      return {
        team: "B" as const,
        boardNum: 1 as const,
        myColor: "b" as const,
        partnerId: roomState.playerB2,
        myOpponentId: roomState.playerA1,
        partnerOpponentId: roomState.playerA2,
        partnerIsWhite: true,
      };
    }
    if (userId && userId === roomState.playerA2) {
      return {
        team: "A" as const,
        boardNum: 2 as const,
        myColor: "b" as const,
        partnerId: roomState.playerA1,
        myOpponentId: roomState.playerB2,
        partnerOpponentId: roomState.playerB1,
        partnerIsWhite: true,
      };
    }
    // Default / B2 (Board 2 White)
    return {
      team: "B" as const,
      boardNum: 2 as const,
      myColor: "w" as const,
      partnerId: roomState.playerB1,
      myOpponentId: roomState.playerA2,
      partnerOpponentId: roomState.playerA1,
      partnerIsWhite: false,
    };
  }, [userId, roomState.playerA1, roomState.playerB1, roomState.playerA2]);

  useEffect(() => {
    setIsBoardFlipped(seatMeta.myColor === "b");
  }, [seatMeta.myColor]);

  const myBoardData = seatMeta.boardNum === 1 ? roomState.board1 : roomState.board2;
  const partnerBoardData = seatMeta.boardNum === 1 ? roomState.board2 : roomState.board1;

  const mySnapshot = useMemo(
    () =>
      replayVariantGame({
        variant: "bughouse",
        pgn: myBoardData.pgn,
        partnerPgn: partnerBoardData.pgn,
      }),
    [myBoardData.pgn, partnerBoardData.pgn]
  );

  const partnerSnapshot = useMemo(
    () =>
      replayVariantGame({
        variant: "bughouse",
        pgn: partnerBoardData.pgn,
        partnerPgn: myBoardData.pgn,
      }),
    [partnerBoardData.pgn, myBoardData.pgn]
  );

  const parseTcMs = useCallback((tc: string): number => {
    const m = tc.match(/^(\d+)min$/);
    if (m) return parseInt(m[1], 10) * 60 * 1000;
    const inc = tc.match(/^(\d+)\|(\d+)$/);
    if (inc) return parseInt(inc[1], 10) * 60 * 1000;
    const s = tc.match(/^(\d+)s$/);
    if (s) return parseInt(s[1], 10) * 1000;
    return 5 * 60 * 1000;
  }, []);

  const getIncMs = useCallback((tc: string): number => {
    const inc = tc.match(/^(\d+)\|(\d+)$/);
    return inc ? parseInt(inc[2], 10) * 1000 : 0;
  }, []);

  const [b1Clocks, setB1Clocks] = useState<{ w: number; b: number }>({ w: 300000, b: 300000 });
  const [b2Clocks, setB2Clocks] = useState<{ w: number; b: number }>({ w: 300000, b: 300000 });
  const myClocksRef = useRef({ w: 300000, b: 300000 });

  // Sync clocks from DB snapshots whenever board PGN/server timestamps update
  useEffect(() => {
    const defMs = parseTcMs(roomState.timeControl);
    const computeBoardClocks = (
      board: typeof roomState.board1,
      snapTurn: "w" | "b",
      hasMoves: boolean
    ) => {
      let w = board.whiteTimeMs ?? defMs;
      let b = board.blackTimeMs ?? defMs;
      if (roomState.status === "in_progress" && hasMoves && board.lastMoveAt) {
        const elapsed = Math.max(0, Date.now() - Date.parse(board.lastMoveAt));
        if (snapTurn === "w") w = Math.max(0, w - elapsed);
        else b = Math.max(0, b - elapsed);
      }
      return { w, b };
    };

    const s1Turn = seatMeta.boardNum === 1 ? mySnapshot.turn : partnerSnapshot.turn;
    const s1Moved = (seatMeta.boardNum === 1 ? mySnapshot.history.length : partnerSnapshot.history.length) > 0;
    const s2Turn = seatMeta.boardNum === 2 ? mySnapshot.turn : partnerSnapshot.turn;
    const s2Moved = (seatMeta.boardNum === 2 ? mySnapshot.history.length : partnerSnapshot.history.length) > 0;

    const c1 = computeBoardClocks(roomState.board1, s1Turn, s1Moved);
    const c2 = computeBoardClocks(roomState.board2, s2Turn, s2Moved);
    setB1Clocks(c1);
    setB2Clocks(c2);
    myClocksRef.current = seatMeta.boardNum === 1 ? c1 : c2;
  }, [
    roomState.status,
    roomState.timeControl,
    roomState.board1,
    roomState.board2,
    seatMeta.boardNum,
    mySnapshot.turn,
    mySnapshot.history.length,
    partnerSnapshot.turn,
    partnerSnapshot.history.length,
    parseTcMs,
  ]);

  // Tick active clocks every 100ms while Bughouse match is live
  useEffect(() => {
    if (roomState.status !== "in_progress") return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const delta = now - last;
      last = now;

      const s1Turn = seatMeta.boardNum === 1 ? mySnapshot.turn : partnerSnapshot.turn;
      const s2Turn = seatMeta.boardNum === 2 ? mySnapshot.turn : partnerSnapshot.turn;
      const s1Active = (seatMeta.boardNum === 1 ? mySnapshot.history.length : partnerSnapshot.history.length) > 0;
      const s2Active = (seatMeta.boardNum === 2 ? mySnapshot.history.length : partnerSnapshot.history.length) > 0;

      if (s1Active) {
        setB1Clocks(prev => {
          const next = {
            w: s1Turn === "w" ? Math.max(0, prev.w - delta) : prev.w,
            b: s1Turn === "b" ? Math.max(0, prev.b - delta) : prev.b,
          };
          if (seatMeta.boardNum === 1) myClocksRef.current = next;
          // Active player flags own zero clock atomically
          if (
            seatMeta.boardNum === 1 &&
            s1Turn === seatMeta.myColor &&
            (s1Turn === "w" ? next.w : next.b) <= 0 &&
            !timeoutHandledRef.current
          ) {
            timeoutHandledRef.current = true;
            const winTeam = seatMeta.team === "A" ? "B" : "A";
            const pgnNow = buildVariantPgn("bughouse", mySnapshot.initialFen, mySnapshot.history);
            setTimeout(() => {
              playSound("game-end");
              sendBughouseGameOver({
                status: "finished",
                winningTeam: winTeam,
                winReason: "by Timeout",
                endedByBoard: 1,
                boardPgn: pgnNow,
              });
              syncBughouseGameOver({
                bughouseId,
                boardNum: 1,
                status: "finished",
                winningTeam: winTeam,
                winReason: "by Timeout",
                boardPgn: pgnNow,
              });
            }, 0);
          }
          return next;
        });
      }

      if (s2Active) {
        setB2Clocks(prev => {
          const next = {
            w: s2Turn === "w" ? Math.max(0, prev.w - delta) : prev.w,
            b: s2Turn === "b" ? Math.max(0, prev.b - delta) : prev.b,
          };
          if (seatMeta.boardNum === 2) myClocksRef.current = next;
          if (
            seatMeta.boardNum === 2 &&
            s2Turn === seatMeta.myColor &&
            (s2Turn === "w" ? next.w : next.b) <= 0 &&
            !timeoutHandledRef.current
          ) {
            timeoutHandledRef.current = true;
            const winTeam = seatMeta.team === "A" ? "B" : "A";
            const pgnNow = buildVariantPgn("bughouse", mySnapshot.initialFen, mySnapshot.history);
            setTimeout(() => {
              playSound("game-end");
              sendBughouseGameOver({
                status: "finished",
                winningTeam: winTeam,
                winReason: "by Timeout",
                endedByBoard: 2,
                boardPgn: pgnNow,
              });
              syncBughouseGameOver({
                bughouseId,
                boardNum: 2,
                status: "finished",
                winningTeam: winTeam,
                winReason: "by Timeout",
                boardPgn: pgnNow,
              });
            }, 0);
          }
          return next;
        });
      }
    }, 100);
    return () => clearInterval(timer);
  }, [
    roomState.status,
    bughouseId,
    seatMeta.boardNum,
    seatMeta.myColor,
    seatMeta.team,
    mySnapshot.turn,
    mySnapshot.history,
    mySnapshot.initialFen,
    partnerSnapshot.turn,
    partnerSnapshot.history.length,
    playSound,
    sendBughouseGameOver,
  ]);

  // Notify sound when partner sends a new capture to your reserve pocket
  const prevPocketSumRef = useRef<number>(0);
  useEffect(() => {
    const p = mySnapshot.pockets[seatMeta.myColor];
    const total = p.p + p.n + p.b + p.r + p.q;
    if (total > prevPocketSumRef.current && roomState.status === "in_progress") {
      playSound("notify");
    }
    prevPocketSumRef.current = total;
  }, [mySnapshot.pockets, seatMeta.myColor, roomState.status, playSound]);

  // Play game-start / game-end sounds once per state change
  useEffect(() => {
    if (roomState.status === "in_progress") {
      gameOverPlayedRef.current = false;
      timeoutHandledRef.current = false;
    } else if (
      (roomState.status === "finished" || roomState.status === "abandoned") &&
      !gameOverPlayedRef.current
    ) {
      gameOverPlayedRef.current = true;
      playSound("game-end");
    }
  }, [roomState.status, playSound]);

  // Visible chat messages (Team chat visible only to same team)
  const visibleChat = useMemo(
    () =>
      chatMessages.filter(
        m => m.scope === "all" || m.team === seatMeta.team
      ),
    [chatMessages, seatMeta.team]
  );

  useEffect(() => {
    if (rightTab === "chat") {
      setUnreadChat(false);
      lastSeenChatCountRef.current = visibleChat.length;
      return;
    }
    if (visibleChat.length > lastSeenChatCountRef.current) {
      const incoming = visibleChat.slice(lastSeenChatCountRef.current);
      lastSeenChatCountRef.current = visibleChat.length;
      if (incoming.some(m => m.senderId !== userId)) {
        setUnreadChat(true);
        playSound("notify");
      }
    }
  }, [visibleChat, rightTab, userId, playSound]);

  const formatClock = (ms: number) => {
    if (ms <= 0) return "0:00";
    if (ms < 20000) return `${(ms / 1000).toFixed(1)}s`;
    const totalSeconds = Math.floor(ms / 1000);
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const isMyTurn = roomState.status === "in_progress" && mySnapshot.turn === seatMeta.myColor;

  const commitMoveOrDrop = (
    input:
      | { type: "move"; from: Square; to: Square }
      | { type: "drop"; piece: DropPieceSymbol; to: Square }
  ) => {
    if (!isMyTurn) return false;
    const res = applyVariantMove(
      mySnapshot,
      input.type === "move"
        ? { type: "move", from: input.from, to: input.to, promotion: "q" }
        : input
    );
    if (!res) return false;

    setSelectedSquare(null);
    setSelectedDropPiece(null);
    setLegalTargets([]);

    if (res.next.isGameOver) playSound("game-end");
    else if (res.next.inCheck) playSound("move-check");
    else if (res.wasPromotion) playSound("promote");
    else if (res.wasCastle) playSound("castle");
    else if (res.wasCapture) playSound("capture");
    else playSound("move-self");

    const inc = getIncMs(roomState.timeControl);
    const prevClocks = myClocksRef.current;
    const nextW = seatMeta.myColor === "w" ? prevClocks.w + inc : prevClocks.w;
    const nextB = seatMeta.myColor === "b" ? prevClocks.b + inc : prevClocks.b;

    sendBughouseMove(seatMeta.boardNum, res.pgn, nextW, nextB);

    if (res.next.isGameOver) {
      let winTeam: "A" | "B" | "draw" = "draw";
      if (res.next.winnerColor === "w") {
        winTeam = seatMeta.boardNum === 1 ? "A" : "B";
      } else if (res.next.winnerColor === "b") {
        winTeam = seatMeta.boardNum === 1 ? "B" : "A";
      }
      sendBughouseGameOver({
        status: "finished",
        winningTeam: winTeam,
        winReason: res.next.gameOverReason || "by Checkmate",
        endedByBoard: seatMeta.boardNum,
        boardPgn: res.pgn,
      });
      syncBughouseGameOver({
        bughouseId,
        boardNum: seatMeta.boardNum,
        status: "finished",
        winningTeam: winTeam,
        winReason: res.next.gameOverReason || "by Checkmate",
        boardPgn: res.pgn,
      });
    } else {
      commitBughouseMove(bughouseId, seatMeta.boardNum, res.pgn, nextW, nextB);
    }
    return true;
  };

  const handleSquareClick = (sq: Square) => {
    if (!isMyTurn) return;
    if (selectedDropPiece) {
      if (legalTargets.includes(sq)) {
        commitMoveOrDrop({ type: "drop", piece: selectedDropPiece, to: sq });
        return;
      }
      setSelectedDropPiece(null);
      setLegalTargets([]);
    }
    if (selectedSquare === sq) {
      setSelectedSquare(null);
      setLegalTargets([]);
      return;
    }
    if (selectedSquare && legalTargets.includes(sq)) {
      commitMoveOrDrop({ type: "move", from: selectedSquare, to: sq });
      return;
    }
    const piece = mySnapshot.chess.get(sq);
    if (piece && piece.color === seatMeta.myColor) {
      setSelectedSquare(sq);
      setLegalTargets(getVariantLegalMoves(mySnapshot, sq).map(m => m.to));
    } else {
      if (selectedSquare) playSound("illegal");
      setSelectedSquare(null);
      setLegalTargets([]);
    }
  };

  const myClocks = seatMeta.boardNum === 1 ? b1Clocks : b2Clocks;
  const partnerClocks = seatMeta.boardNum === 1 ? b2Clocks : b1Clocks;
  const myOppColor = seatMeta.myColor === "w" ? "b" : "w";

  const filledCount = [
    roomState.playerA1,
    roomState.playerB1,
    roomState.playerA2,
    roomState.playerB2,
  ].filter(Boolean).length;

  // === WAITING ROOM (1/4 -> 4/4 QUEUE) ===
  if (roomState.status === "waiting") {
    const seats = [
      { label: "Team A · Board 1 (White)", uid: roomState.playerA1 },
      { label: "Team B · Board 1 (Black)", uid: roomState.playerB1 },
      { label: "Team A · Board 2 (Black)", uid: roomState.playerA2 },
      { label: "Team B · Board 2 (White)", uid: roomState.playerB2 },
    ];
    return (
      <main className="min-h-screen bg-[var(--bg)] flex items-center justify-center p-4 font-sans">
        <div
          data-testid="bughouse-waiting-card"
          className="w-full max-w-[460px] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl flex flex-col gap-5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-[var(--cta-bg)] text-[var(--cta-text)] flex items-center justify-center">
                <Swords className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[var(--text-primary)]">
                  Bughouse 2v2 Queue
                </h1>
                <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                  {roomState.timeControl} · {roomState.isRated ? "Rated" : "Casual"} · {filledCount}/4 players
                </p>
              </div>
            </div>
            <span className="text-xs font-mono tabular-nums font-bold px-2.5 py-1 rounded-full bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-primary)]">
              {filledCount}/4
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2">
            {seats.map((seat, idx) => {
              const p = seat.uid ? profiles[seat.uid] : null;
              return (
                <div
                  key={idx}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]"
                >
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    {seat.label}
                  </span>
                  {seat.uid ? (
                    <span className="text-xs font-bold text-[var(--text-primary)] tabular-nums">
                      {p?.username ?? "Seated"} {p ? `(${p.rating})` : ""}
                    </span>
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">Open seat</span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/play/online?bughouseId=${bughouseId}`;
                navigator.clipboard.writeText(url);
                setCopiedLink(true);
                toast.success("Copied Bughouse invite link.");
                setTimeout(() => setCopiedLink(false), 2000);
              }}
              className="flex-1 py-2.5 px-3 rounded-xl bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copiedLink ? "Link Copied" : "Copy Room Link"}
            </button>
            <button
              type="button"
              onClick={async () => {
                await leaveBughouseQueue(bughouseId).catch(() => {});
                router.push("/play/online");
              }}
              className="py-2.5 px-4 rounded-xl bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] text-[var(--text-primary)] font-semibold text-xs transition-colors"
            >
              Cancel Search
            </button>
          </div>
        </div>
      </main>
    );
  }

  // === LIVE 2v2 BUGHOUSE ARENA ===
  const rows = mySnapshot.board.map(r =>
    r.map(p => (p ? (p.color === "w" ? p.type.toUpperCase() : p.type) : null))
  );
  const visualRows = isBoardFlipped ? [...rows].reverse().map(r => [...r].reverse()) : rows;
  const oppProfile = seatMeta.myOpponentId ? profiles[seatMeta.myOpponentId] : null;
  const myProf = userId ? profiles[userId] : null;
  const partnerProf = seatMeta.partnerId ? profiles[seatMeta.partnerId] : null;
  const partnerOppProf = seatMeta.partnerOpponentId ? profiles[seatMeta.partnerOpponentId] : null;
  const didMyTeamWin = roomState.winningTeam === seatMeta.team;

  return (
    <main className="h-[100dvh] max-h-[100dvh] overflow-hidden bg-[var(--bg)] font-sans flex flex-col items-center">
      <div className="flex-1 w-full max-w-[1536px] flex flex-col lg:flex-row items-stretch justify-center px-3 sm:px-4 pt-2 pb-2 lg:pt-4 lg:pb-4 h-full min-h-0 overflow-hidden gap-2 lg:gap-6 xl:gap-10">
        {/* Left/Center: Active Player's Board */}
        <div className="w-full flex-1 flex flex-col items-center justify-center lg:pr-14 min-h-0">
          <div
            data-testid="bughouse-my-board"
            className="flex flex-col items-center w-full relative shrink-0 max-w-[min(92vw,42dvh)] sm:max-w-[min(88vw,46dvh)] lg:w-[min(640px,calc(100dvh-140px))] lg:max-w-[min(640px,calc(100dvh-140px))]"
          >
            {/* Board Toolbar */}
            <div className="w-full lg:w-auto flex justify-end lg:absolute lg:-top-2 lg:-right-[52px] flex-row lg:flex-col gap-2 z-50 mb-1.5 lg:mb-0">
              <button
                onClick={onOpenSettings}
                className="p-2.5 rounded-full bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-[var(--border)] shadow-lg"
                title="Settings"
              >
                <Settings className="w-5 h-5" />
              </button>
              <button
                onClick={() => setIsBoardFlipped(v => !v)}
                className="p-2.5 rounded-full bg-[var(--surface-alt)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-[var(--border)] shadow-lg flex flex-col items-center gap-[2px]"
                title="Flip Board"
              >
                <ArrowLeft className="w-[14px] h-[14px] -ml-1" />
                <ArrowLeft className="w-[14px] h-[14px] -mr-1 rotate-180" />
              </button>
            </div>

            {/* Opponent Top Bar */}
            <div className="w-full flex items-center justify-between bg-[var(--surface)] px-2.5 py-1.5 rounded-t-xl border border-[var(--border)] border-b-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[var(--skeleton)] border border-[var(--border)] flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-[var(--text-secondary)]" />
                </div>
                <span className="font-bold text-[13px] text-[var(--text-primary)] truncate">
                  {oppProfile?.username ?? "Opponent"}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {oppProfile ? `(${oppProfile.rating})` : ""}
                </span>
                <PingIndicator
                  pingMs={myPingMs}
                  online={!seatMeta.myOpponentId || onlineUserIds.has(seatMeta.myOpponentId)}
                  label={oppProfile?.username ?? "Opponent"}
                  tooltipPlacement="bottom"
                />
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1" data-testid="bh-opponent-pocket">
                  {(["p", "n", "b", "r", "q"] as DropPieceSymbol[]).map(sym => {
                    const cnt = mySnapshot.pockets[myOppColor][sym] ?? 0;
                    if (cnt <= 0) return null;
                    return (
                      <div
                        key={sym}
                        className="relative w-6 h-6 rounded border bg-[var(--surface-alt)] border-[var(--border)] p-0.5"
                      >
                        <PieceImg
                          code={myOppColor === "w" ? sym.toUpperCase() : sym}
                          pieceTheme={pieceTheme}
                        />
                        {cnt > 1 && (
                          <span className="absolute -top-1 -right-1 text-[9px] font-bold px-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--text-primary)] tabular-nums">
                            {cnt}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div
                  className={`px-3 py-0.5 border rounded-lg font-mono tabular-nums font-bold text-[14px] w-[72px] text-center ${
                    !isMyTurn && roomState.status === "in_progress"
                      ? "bg-[var(--text-primary)] text-[var(--bg)] border-[var(--text-primary)]"
                      : "bg-[var(--bg-alt)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                  }`}
                >
                  {formatClock(myOppColor === "w" ? myClocks.w : myClocks.b)}
                </div>
              </div>
            </div>

            {/* Active Board Square Grid */}
            <div className="w-full aspect-square relative shrink-0 border border-[var(--border)] overflow-hidden">
              <img
                src={BOARD_THEME_ASSETS[boardTheme] ?? `/boards/${boardTheme}.png`}
                alt="Chess Board"
                className="absolute inset-0 w-full h-full object-cover"
              />
              <div className="relative z-10 w-full h-full grid grid-cols-8 grid-rows-8">
                {visualRows.map((row, vr) =>
                  row.map((code, vc) => {
                    const lr = isBoardFlipped ? 7 - vr : vr;
                    const lc = isBoardFlipped ? 7 - vc : vc;
                    const sq = toSquare(lr, lc);
                    const isSelected = selectedSquare === sq;
                    const isTarget = legalTargets.includes(sq);
                    const isLast =
                      mySnapshot.lastMoveMeta?.from === sq || mySnapshot.lastMoveMeta?.to === sq;
                    const pieceObj = mySnapshot.chess.get(sq);
                    const isCheck =
                      mySnapshot.inCheck &&
                      pieceObj?.type === "k" &&
                      pieceObj.color === mySnapshot.turn;

                    return (
                      <div
                        key={sq}
                        onClick={() => handleSquareClick(sq)}
                        className="relative flex items-center justify-center cursor-pointer"
                      >
                        {isCheck && (
                          <div className="absolute inset-0 bg-red-500/45 animate-pulse z-[2]" />
                        )}
                        {isLast && (
                          <div className="absolute inset-[4%] rounded bg-amber-300/30" />
                        )}
                        {isSelected && (
                          <div className="absolute inset-[6%] rounded ring-2 ring-[var(--cta-bg)] z-[4]" />
                        )}
                        {isTarget && (
                          <div
                            className={
                              code
                                ? "absolute inset-[10%] rounded-full border-[5px] border-black/25 dark:border-white/40 z-[5]"
                                : "absolute h-[26%] w-[26%] rounded-full bg-black/25 dark:bg-white/45 z-[5]"
                            }
                          />
                        )}
                        {code && (
                          <div className="w-[85%] h-[85%] relative z-[3]">
                            <PieceImg code={code} pieceTheme={pieceTheme} />
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {/* Match Ended Overlay */}
                {roomState.status !== "in_progress" && (
                  <div className="absolute inset-0 z-[100] flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
                    <div className="bg-[var(--surface)] border border-[var(--border)] p-6 rounded-2xl shadow-2xl w-[320px] text-center flex flex-col items-center gap-3">
                      <div className="w-14 h-14 rounded-full bg-[var(--surface-hover)] border border-[var(--border)] flex items-center justify-center text-[#eab308]">
                        <Crown className="w-7 h-7" />
                      </div>
                      <h2 className="text-xl font-black text-[var(--text-primary)]">
                        {roomState.winningTeam === "draw"
                          ? "Match Drawn"
                          : didMyTeamWin
                            ? `Team ${seatMeta.team} Won!`
                            : `Team ${seatMeta.team} Lost`}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Board {roomState.endedByBoard ?? seatMeta.boardNum} · {roomState.winReason || "Finished"}
                      </p>
                      <button
                        type="button"
                        disabled={isRequeuing}
                        onClick={async () => {
                          setIsRequeuing(true);
                          try {
                            const res = await findOrCreateBughouseMatch({
                              timeControl: roomState.timeControl,
                              isRated: roomState.isRated,
                            });
                            if ("bughouseId" in res && res.bughouseId) {
                              router.push(`/play/online?bughouseId=${res.bughouseId}`);
                            }
                          } finally {
                            setIsRequeuing(false);
                          }
                        }}
                        className="w-full py-2.5 rounded-xl bg-[var(--cta-bg)] hover:bg-[var(--cta-hover)] text-[var(--cta-text)] font-bold text-sm flex items-center justify-center gap-2"
                      >
                        <RotateCcw className="w-4 h-4" />
                        {isRequeuing ? "Queuing..." : "Play Bughouse Again"}
                      </button>
                      <button
                        type="button"
                        onClick={() => router.push("/play/online")}
                        className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        Return to Lobby
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Self Bottom Bar + Interactive Drop Pocket */}
            <div className="w-full flex items-center justify-between bg-[var(--surface)] px-2.5 py-1.5 rounded-b-xl border border-[var(--border)] border-t-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[var(--cta-bg)] border border-[var(--border)] flex items-center justify-center shrink-0">
                  <User className="w-4 h-4 text-[var(--cta-text)]" />
                </div>
                <span className="font-bold text-[13px] text-[var(--text-primary)] truncate">
                  {myProf?.username ?? "You"}
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-secondary)]">
                  Team {seatMeta.team} · B{seatMeta.boardNum}
                </span>
                <PingIndicator pingMs={myPingMs} online={true} tooltipPlacement="top" />
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1" data-testid="bughouse-my-pocket">
                  {(["p", "n", "b", "r", "q"] as DropPieceSymbol[]).map(sym => {
                    const cnt = mySnapshot.pockets[seatMeta.myColor][sym] ?? 0;
                    if (cnt <= 0) return null;
                    const active = selectedDropPiece === sym;
                    return (
                      <button
                        key={sym}
                        type="button"
                        disabled={!isMyTurn}
                        onClick={() => {
                          if (!isMyTurn) return;
                          if (active) {
                            setSelectedDropPiece(null);
                            setLegalTargets([]);
                          } else {
                            setSelectedSquare(null);
                            setSelectedDropPiece(sym);
                            setLegalTargets(getVariantLegalDropSquares(mySnapshot, sym));
                          }
                        }}
                        className={`relative w-7 h-7 rounded-md border flex items-center justify-center p-0.5 transition-colors ${
                          active
                            ? "bg-[var(--cta-bg)] border-[var(--border-hover)]"
                            : "bg-[var(--surface-alt)] border-[var(--border)] hover:bg-[var(--surface-hover)]"
                        }`}
                        title={`Drop ${sym.toUpperCase()} (${cnt})`}
                      >
                        <PieceImg
                          code={seatMeta.myColor === "w" ? sym.toUpperCase() : sym}
                          pieceTheme={pieceTheme}
                        />
                        {cnt > 1 && (
                          <span className="absolute -top-1 -right-1 text-[9px] font-bold px-1 rounded-full bg-[var(--cta-bg)] text-[var(--cta-text)] tabular-nums">
                            {cnt}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div
                  className={`px-3 py-0.5 border rounded-lg font-mono tabular-nums font-bold text-[14px] w-[72px] text-center ${
                    isMyTurn
                      ? "bg-[var(--text-primary)] text-[var(--bg)] border-[var(--text-primary)]"
                      : "bg-[var(--bg-alt)] text-[var(--text-primary)] border-[var(--border-subtle)]"
                  }`}
                >
                  {formatClock(seatMeta.myColor === "w" ? myClocks.w : myClocks.b)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Side Panel: Partner Board, Team Chat & Teams */}
        <div className="w-full lg:w-[380px] xl:w-[440px] bg-[var(--surface-alt)] lg:bg-[var(--surface)] border border-[var(--border)] rounded-2xl shadow-xl flex flex-col overflow-hidden flex-1 min-h-0 lg:flex-none lg:h-[calc(100dvh-2rem)] lg:max-h-[760px]">
          <div className="flex border-b border-[var(--border)] bg-[var(--surface-alt)]">
            <button
              onClick={() => setRightTab("partner")}
              className={`flex-1 py-3 flex flex-col items-center relative ${
                rightTab === "partner" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
              }`}
            >
              <LayoutGrid className="w-5 h-5 mb-1" />
              <span className="text-xs font-semibold">Partner & Moves</span>
              {rightTab === "partner" && <div className="absolute bottom-0 inset-x-0 h-[3px] bg-[var(--text-primary)]" />}
            </button>
            <button
              onClick={() => {
                setRightTab("chat");
                setUnreadChat(false);
                lastSeenChatCountRef.current = visibleChat.length;
              }}
              className={`flex-1 py-3 flex flex-col items-center relative ${
                rightTab === "chat" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
              }`}
            >
              <MessageSquare className="w-5 h-5 mb-1" />
              <span className="text-xs font-semibold">Team Chat</span>
              {unreadChat && rightTab !== "chat" && (
                <span className="absolute top-2 right-6 flex h-2.5 w-2.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
                </span>
              )}
              {rightTab === "chat" && <div className="absolute bottom-0 inset-x-0 h-[3px] bg-[var(--text-primary)]" />}
            </button>
            <button
              onClick={() => setRightTab("teams")}
              className={`flex-1 py-3 flex flex-col items-center relative ${
                rightTab === "teams" ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"
              }`}
            >
              <Users className="w-5 h-5 mb-1" />
              <span className="text-xs font-semibold">Teams</span>
              {rightTab === "teams" && <div className="absolute bottom-0 inset-x-0 h-[3px] bg-[var(--text-primary)]" />}
            </button>
          </div>

          <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] overflow-hidden">
            {rightTab === "partner" && (
              <div className="flex-1 min-h-0 flex flex-col p-3 gap-3 overflow-y-auto custom-scrollbar">
                <PartnerBoardMini
                  snapshot={partnerSnapshot}
                  partnerName={partnerProf?.username ?? "Partner"}
                  opponentName={partnerOppProf?.username ?? "Opponent"}
                  partnerIsWhite={seatMeta.partnerIsWhite}
                  partnerOnline={Boolean(seatMeta.partnerId && onlineUserIds.has(seatMeta.partnerId))}
                  opponentOnline={Boolean(
                    seatMeta.partnerOpponentId && onlineUserIds.has(seatMeta.partnerOpponentId)
                  )}
                  partnerClockMs={seatMeta.partnerIsWhite ? partnerClocks.w : partnerClocks.b}
                  opponentClockMs={seatMeta.partnerIsWhite ? partnerClocks.b : partnerClocks.w}
                  boardTheme={boardTheme}
                  pieceTheme={pieceTheme}
                  formatClock={formatClock}
                  boardLabel={`Board ${seatMeta.boardNum === 1 ? 2 : 1}`}
                />

                {/* My Board Moves List */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 flex-1 min-h-[120px] overflow-y-auto custom-scrollbar">
                  <div className="text-[11px] font-bold text-[var(--text-secondary)] mb-1.5">
                    Board {seatMeta.boardNum} Moves
                  </div>
                  <div className="grid grid-cols-[26px_1fr_1fr] gap-1 text-xs">
                    {mySnapshot.history
                      .reduce((pairs: string[][], m, i) => {
                        if (i % 2 === 0) pairs.push([m]);
                        else pairs[pairs.length - 1].push(m);
                        return pairs;
                      }, [])
                      .map((pair, idx) => (
                        <React.Fragment key={idx}>
                          <span className="text-[var(--text-muted)] font-mono tabular-nums text-right pr-1">
                            {idx + 1}.
                          </span>
                          <span className="font-semibold text-[var(--text-primary)]">{pair[0]}</span>
                          <span className="font-semibold text-[var(--text-primary)]">
                            {pair[1] ?? ""}
                          </span>
                        </React.Fragment>
                      ))}
                  </div>
                </div>

                {roomState.status === "in_progress" && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!showResignConfirm) {
                        setShowResignConfirm(true);
                        setTimeout(() => setShowResignConfirm(false), 3000);
                        return;
                      }
                      const winTeam = seatMeta.team === "A" ? "B" : "A";
                      const pgnNow = buildVariantPgn("bughouse", mySnapshot.initialFen, mySnapshot.history);
                      playSound("game-end");
                      sendBughouseGameOver({
                        status: "finished",
                        winningTeam: winTeam,
                        winReason: "by Resignation",
                        endedByBoard: seatMeta.boardNum,
                        boardPgn: pgnNow,
                      });
                      syncBughouseGameOver({
                        bughouseId,
                        boardNum: seatMeta.boardNum,
                        status: "finished",
                        winningTeam: winTeam,
                        winReason: "by Resignation",
                        boardPgn: pgnNow,
                      });
                      setShowResignConfirm(false);
                    }}
                    className={`w-full py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                      showResignConfirm
                        ? "bg-[var(--error-bg)] border-[var(--error-border)] text-[var(--error-text)]"
                        : "bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border-[var(--border)] text-[var(--text-secondary)]"
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {showResignConfirm ? "Confirm Team Resign?" : "Resign 2v2 Match"}
                  </button>
                )}
              </div>
            )}

            {rightTab === "chat" && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border)] bg-[var(--surface-alt)]">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">Audience</span>
                  <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
                    {(["team", "all"] as const).map(s => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setChatScope(s)}
                        className={`px-2.5 py-0.5 rounded text-xs font-semibold ${
                          chatScope === s
                            ? "bg-[var(--cta-bg)] text-[var(--cta-text)]"
                            : "text-[var(--text-muted)]"
                        }`}
                      >
                        {s === "team" ? "Partner Only" : "All Players"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
                  {visibleChat.map((msg, idx) => {
                    const isMe = msg.senderId === userId;
                    return (
                      <div key={idx} className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}>
                        <span className="text-[10px] text-[var(--text-muted)] mb-0.5">
                          {msg.senderName} · {msg.scope === "team" ? "Team" : "All"}
                        </span>
                        <div
                          className={`max-w-[80%] px-3 py-1.5 rounded-2xl text-xs ${
                            isMe
                              ? "bg-[var(--cta-bg)] text-[var(--cta-text)] rounded-br-sm"
                              : "bg-[var(--surface-alt)] border border-[var(--border)] text-[var(--text-primary)] rounded-bl-sm"
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="p-2.5 border-t border-[var(--border)] flex gap-2">
                  <input
                    value={chatInput}
                    onChange={e => setChatInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === "Enter" && chatInput.trim() && userId) {
                        sendBughouseChat({
                          senderId: userId,
                          senderName: myProf?.username ?? "You",
                          text: chatInput.trim(),
                          scope: chatScope,
                          team: seatMeta.team,
                          timestamp: Date.now(),
                        });
                        setChatInput("");
                      }
                    }}
                    placeholder={chatScope === "team" ? "Message partner..." : "Message all 4 players..."}
                    className="flex-1 bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none"
                  />
                  <button
                    type="button"
                    disabled={!chatInput.trim()}
                    onClick={() => {
                      if (!chatInput.trim() || !userId) return;
                      sendBughouseChat({
                        senderId: userId,
                        senderName: myProf?.username ?? "You",
                        text: chatInput.trim(),
                        scope: chatScope,
                        team: seatMeta.team,
                        timestamp: Date.now(),
                      });
                      setChatInput("");
                    }}
                    className="px-3 py-1.5 rounded-xl bg-[var(--cta-bg)] text-[var(--cta-text)] disabled:opacity-40 text-xs font-bold"
                  >
                    Send
                  </button>
                </div>
              </div>
            )}

            {rightTab === "teams" && (
              <div className="p-4 flex flex-col gap-3">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 flex flex-col gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <Info className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    2v2 Match Roster ({roomState.timeControl} · {roomState.isRated ? "Rated" : "Casual"})
                  </div>
                  {[
                    { team: "Team A", role: "Board 1 White", uid: roomState.playerA1 },
                    { team: "Team A", role: "Board 2 Black", uid: roomState.playerA2 },
                    { team: "Team B", role: "Board 1 Black", uid: roomState.playerB1 },
                    { team: "Team B", role: "Board 2 White", uid: roomState.playerB2 },
                  ].map((s, idx) => {
                    const p = s.uid ? profiles[s.uid] : null;
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs px-2.5 py-2 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)]"
                      >
                        <span className="text-[var(--text-secondary)] font-semibold">
                          {s.team} · {s.role}
                        </span>
                        <span className="font-bold text-[var(--text-primary)] tabular-nums">
                          {p ? `${p.username} (${p.rating})` : "Connecting..."}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => router.push("/play/online")}
                  className="w-full py-2.5 rounded-xl bg-[var(--surface-alt)] border border-[var(--border)] text-xs font-bold text-[var(--text-primary)]"
                >
                  Leave Arena
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
