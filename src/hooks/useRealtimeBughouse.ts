"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export type BughouseStatus = "waiting" | "in_progress" | "finished" | "abandoned" | "aborted";

export interface BughouseBoardData {
  matchId: string | null;
  pgn: string;
  whitePlayerId: string | null;
  blackPlayerId: string | null;
  whiteTimeMs: number | null;
  blackTimeMs: number | null;
  lastMoveAt: string | null;
}

export interface BughouseRoomState {
  id: string | null;
  status: BughouseStatus;
  timeControl: string;
  isRated: boolean;
  playerA1: string | null;
  playerB1: string | null;
  playerA2: string | null;
  playerB2: string | null;
  winningTeam: "A" | "B" | "draw" | null;
  winReason: string | null;
  endedByBoard: 1 | 2 | null;
  board1: BughouseBoardData;
  board2: BughouseBoardData;
}

export interface BughouseChatMessage {
  senderId: string;
  senderName: string;
  text: string;
  scope: "team" | "all";
  team: "A" | "B";
  timestamp: number;
}

const EMPTY_BOARD: BughouseBoardData = {
  matchId: null,
  pgn: "",
  whitePlayerId: null,
  blackPlayerId: null,
  whiteTimeMs: null,
  blackTimeMs: null,
  lastMoveAt: null,
};

const INITIAL_ROOM: BughouseRoomState = {
  id: null,
  status: "waiting",
  timeControl: "5min",
  isRated: true,
  playerA1: null,
  playerB1: null,
  playerA2: null,
  playerB2: null,
  winningTeam: null,
  winReason: null,
  endedByBoard: null,
  board1: EMPTY_BOARD,
  board2: EMPTY_BOARD,
};

export function useRealtimeBughouse(bughouseId: string | null, currentUserId?: string | null) {
  const [roomState, setRoomState] = useState<BughouseRoomState>(INITIAL_ROOM);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [chatMessages, setChatMessages] = useState<BughouseChatMessage[]>([]);
  const [myPingMs, setMyPingMs] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(bughouseId));

  const supabase = createSupabaseBrowserClient();
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;

  const loadFullRoom = useCallback(async () => {
    if (!bughouseId) return;
    const { data: room } = await supabase
      .from("bughouse_matches")
      .select("*")
      .eq("id", bughouseId)
      .single();

    if (!room) {
      setIsLoading(false);
      return;
    }

    let b1 = EMPTY_BOARD;
    let b2 = EMPTY_BOARD;
    if (room.board1_match_id && room.board2_match_id) {
      const { data: matches } = await supabase
        .from("matches")
        .select("*")
        .in("id", [room.board1_match_id, room.board2_match_id]);

      const m1 = matches?.find((m: any) => m.id === room.board1_match_id);
      const m2 = matches?.find((m: any) => m.id === room.board2_match_id);

      if (m1) {
        b1 = {
          matchId: m1.id,
          pgn: m1.pgn || "",
          whitePlayerId: m1.white_player_id,
          blackPlayerId: m1.black_player_id,
          whiteTimeMs: m1.white_time_ms ?? null,
          blackTimeMs: m1.black_time_ms ?? null,
          lastMoveAt: m1.last_move_at ?? null,
        };
      }
      if (m2) {
        b2 = {
          matchId: m2.id,
          pgn: m2.pgn || "",
          whitePlayerId: m2.white_player_id,
          blackPlayerId: m2.black_player_id,
          whiteTimeMs: m2.white_time_ms ?? null,
          blackTimeMs: m2.black_time_ms ?? null,
          lastMoveAt: m2.last_move_at ?? null,
        };
      }
    }

    setRoomState(prev => ({
      id: room.id,
      status: room.status,
      timeControl: room.time_control || "5min",
      isRated: room.is_rated ?? true,
      playerA1: room.player_a1,
      playerB1: room.player_b1,
      playerA2: room.player_a2,
      playerB2: room.player_b2,
      winningTeam: room.winning_team ?? null,
      winReason: room.win_reason ?? null,
      endedByBoard: room.ended_by_board ?? null,
      board1: b1.matchId ? (b1.pgn.length >= prev.board1.pgn.length ? b1 : prev.board1) : EMPTY_BOARD,
      board2: b2.matchId ? (b2.pgn.length >= prev.board2.pgn.length ? b2 : prev.board2) : EMPTY_BOARD,
    }));
    setIsLoading(false);
  }, [bughouseId, supabase]);

  useEffect(() => {
    setChatMessages([]);
    setOnlineUserIds(new Set());
    setRoomState(INITIAL_ROOM);
    if (!bughouseId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    loadFullRoom();
  }, [bughouseId, loadFullRoom]);

  // Fallback polling while room is in waiting state so 1/4 -> 4/4 updates reliably
  useEffect(() => {
    if (!bughouseId || roomState.status !== "waiting") return;
    const poll = setInterval(() => {
      loadFullRoom();
    }, 2000);
    return () => clearInterval(poll);
  }, [bughouseId, roomState.status, loadFullRoom]);

  useEffect(() => {
    if (!bughouseId) {
      setMyPingMs(null);
      return;
    }

    const presenceKey = currentUserId || `anon-${Math.random().toString(36).slice(2, 8)}`;
    const channel = supabase.channel(`bughouse:${bughouseId}`, {
      config: {
        presence: { key: presenceKey },
        broadcast: { self: false, ack: true },
      },
    });
    channelRef.current = channel;

    let cancelled = false;
    let initialPingTimeout: ReturnType<typeof setTimeout> | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;

    const measurePing = async () => {
      if (cancelled || channelRef.current !== channel || channel.state !== "joined") return;
      const t0 = performance.now();
      try {
        const res = await channel.send({
          type: "broadcast",
          event: "ping_probe",
          payload: { senderId: currentUserIdRef.current },
        });
        if (!cancelled && res === "ok") {
          setMyPingMs(Math.max(1, Math.round(performance.now() - t0)));
        }
      } catch {
        // ignore transient errors
      }
    };

    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        const uids = new Set<string>();
        for (const p of Object.values(state).flat() as Array<{ user_id?: string }>) {
          if (p?.user_id) uids.add(p.user_id);
        }
        setOnlineUserIds(uids);
      })
      .on("broadcast", { event: "bh_move" }, ({ payload }: any) => {
        if (!payload?.boardNum || !payload?.pgn) return;
        setRoomState(prev => {
          const key = payload.boardNum === 1 ? "board1" : "board2";
          return {
            ...prev,
            [key]: {
              ...prev[key],
              pgn: payload.pgn,
              whiteTimeMs: typeof payload.whiteTimeMs === "number" ? payload.whiteTimeMs : prev[key].whiteTimeMs,
              blackTimeMs: typeof payload.blackTimeMs === "number" ? payload.blackTimeMs : prev[key].blackTimeMs,
              lastMoveAt: payload.lastMoveAt ?? new Date().toISOString(),
            },
          };
        });
      })
      .on("broadcast", { event: "bh_game_over" }, ({ payload }: any) => {
        if (!payload?.status) return;
        setRoomState(prev => ({
          ...prev,
          status: payload.status,
          winningTeam: payload.winningTeam ?? prev.winningTeam,
          winReason: payload.winReason ?? prev.winReason,
          endedByBoard: payload.endedByBoard ?? prev.endedByBoard,
          ...(payload.boardNum && payload.boardPgn
            ? {
                [payload.boardNum === 1 ? "board1" : "board2"]: {
                  ...prev[payload.boardNum === 1 ? "board1" : "board2"],
                  pgn: payload.boardPgn,
                },
              }
            : {}),
        }));
      })
      .on("broadcast", { event: "bh_chat" }, ({ payload }: any) => {
        if (!payload?.text || !payload?.senderId) return;
        setChatMessages(prev => [...prev, payload as BughouseChatMessage]);
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "bughouse_matches",
          filter: `id=eq.${bughouseId}`,
        },
        () => {
          loadFullRoom();
        }
      )
      .subscribe(async (status: string) => {
        if (status === "SUBSCRIBED") {
          const uid = currentUserIdRef.current || (await supabase.auth.getUser()).data?.user?.id;
          if (uid) {
            await channel.track({ user_id: uid });
          }
          initialPingTimeout = setTimeout(() => measurePing(), 250);
          pingInterval = setInterval(() => measurePing(), 4000);
        }
      });

    return () => {
      cancelled = true;
      if (initialPingTimeout) clearTimeout(initialPingTimeout);
      if (pingInterval) clearInterval(pingInterval);
      if (channelRef.current === channel) channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [bughouseId, currentUserId, supabase, loadFullRoom]);

  const sendBughouseMove = useCallback(
    (boardNum: 1 | 2, pgn: string, whiteTimeMs: number, blackTimeMs: number) => {
      const nowIso = new Date().toISOString();
      const key = boardNum === 1 ? "board1" : "board2";
      setRoomState(prev => ({
        ...prev,
        [key]: {
          ...prev[key],
          pgn,
          whiteTimeMs,
          blackTimeMs,
          lastMoveAt: nowIso,
        },
      }));
      if (!channelRef.current || channelRef.current.state !== "joined") return;
      channelRef.current.send({
        type: "broadcast",
        event: "bh_move",
        payload: { boardNum, pgn, whiteTimeMs, blackTimeMs, lastMoveAt: nowIso },
      });
    },
    []
  );

  const sendBughouseGameOver = useCallback(
    (args: {
      status: BughouseStatus;
      winningTeam: "A" | "B" | "draw";
      winReason: string;
      endedByBoard: 1 | 2;
      boardPgn?: string;
    }) => {
      setRoomState(prev => ({
        ...prev,
        status: args.status,
        winningTeam: args.winningTeam,
        winReason: args.winReason,
        endedByBoard: args.endedByBoard,
      }));
      if (!channelRef.current || channelRef.current.state !== "joined") return;
      channelRef.current.send({
        type: "broadcast",
        event: "bh_game_over",
        payload: {
          ...args,
          boardNum: args.endedByBoard,
          boardPgn: args.boardPgn,
        },
      });
    },
    []
  );

  const sendBughouseChat = useCallback((msg: BughouseChatMessage) => {
    setChatMessages(prev => [...prev, msg]);
    if (!channelRef.current || channelRef.current.state !== "joined") return;
    channelRef.current.send({
      type: "broadcast",
      event: "bh_chat",
      payload: msg,
    });
  }, []);

  return {
    roomState,
    onlineUserIds,
    chatMessages,
    myPingMs,
    isLoading,
    sendBughouseMove,
    sendBughouseGameOver,
    sendBughouseChat,
    refreshRoom: loadFullRoom,
  };
}
