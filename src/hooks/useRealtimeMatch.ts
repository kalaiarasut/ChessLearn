import { useEffect, useState, useCallback, useRef } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export type MatchStatus = "waiting" | "invite_only" | "in_progress" | "finished" | "abandoned" | "aborted";

export interface RealtimeMatchState {
  pgn: string;
  latestMove?: string;
  status: MatchStatus;
  opponentOnline: boolean;
  whitePlayerId: string | null;
  blackPlayerId: string | null;
  winnerId: string | null;
  gameOverReason: string | null;
  chatStatus: "disabled" | "pending_white" | "pending_black" | "enabled";
  timeControl: string | null;
  variant: string | null;
  initialFen: string | null;
  isRated: boolean;
  whiteTimeMs: number | null;
  blackTimeMs: number | null;
  lastMoveAt: string | null;
  updatedAt: string | null;
}

export interface RematchOffer {
  newMatchId: string;
  senderId: string;
}

const INITIAL_GAME_STATE: RealtimeMatchState = {
  pgn: "",
  status: "waiting",
  opponentOnline: false,
  whitePlayerId: null,
  blackPlayerId: null,
  winnerId: null,
  gameOverReason: null,
  chatStatus: "disabled",
  timeControl: null,
  variant: null,
  initialFen: null,
  isRated: true,
  whiteTimeMs: null,
  blackTimeMs: null,
  lastMoveAt: null,
  updatedAt: null,
};

function countPgnTokens(pgn: string): number {
  if (!pgn) return 0;
  return pgn
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\*\s*$/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function useRealtimeMatch(matchId: string | null, currentUserId?: string | null) {
  const [drawOfferReceived, setDrawOfferReceived] = useState(false);
  const [rematchOfferReceived, setRematchOfferReceived] = useState<RematchOffer | null>(null);
  const [rematchAcceptedMatchId, setRematchAcceptedMatchId] = useState<string | null>(null);
  const [rematchDeclined, setRematchDeclined] = useState(false);
  const [gameState, setGameState] = useState<RealtimeMatchState>(INITIAL_GAME_STATE);
  const [chatMessages, setChatMessages] = useState<{ senderId: string; text: string; timestamp: number }[]>([]);
  const [myPingMs, setMyPingMs] = useState<number | null>(null);
  const [opponentPingMs, setOpponentPingMs] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(matchId));
  const [error, setError] = useState<string | null>(null);

  const supabase = createSupabaseBrowserClient();
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const currentUserIdRef = useRef(currentUserId);
  const myPingMsRef = useRef<number | null>(null);
  currentUserIdRef.current = currentUserId;

  // Reset per-match transient state and fetch initial match state whenever matchId changes
  useEffect(() => {
    setDrawOfferReceived(false);
    setRematchOfferReceived(null);
    setRematchAcceptedMatchId(null);
    setRematchDeclined(false);
    setChatMessages([]);
    setError(null);
    setGameState(INITIAL_GAME_STATE);

    if (!matchId) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    const fetchMatch = async () => {
      setIsLoading(true);
      const { data, error: fetchError } = await supabase
        .from("matches")
        .select("*")
        .eq("id", matchId)
        .single();

      if (cancelled) return;

      if (fetchError || !data) {
        setError("Match not found or accessible.");
      } else {
        setGameState(prev => ({
          ...prev,
          pgn: data.pgn || "",
          status: data.status,
          whitePlayerId: data.white_player_id,
          blackPlayerId: data.black_player_id,
          winnerId: data.winner_id ?? null,
          chatStatus: data.chat_status || "disabled",
          timeControl: data.time_control,
          variant: data.variant,
          initialFen: data.initial_fen,
          isRated: data.is_rated ?? true,
          whiteTimeMs: data.white_time_ms ?? null,
          blackTimeMs: data.black_time_ms ?? null,
          lastMoveAt: data.last_move_at ?? null,
          updatedAt: data.updated_at,
        }));
      }
      setIsLoading(false);
    };

    fetchMatch();
    return () => {
      cancelled = true;
    };
  }, [matchId, supabase]);

  // Fallback poll while in matchmaking waiting state so match start never stalls if WS misses UPDATE
  useEffect(() => {
    if (!matchId || (gameState.status !== "waiting" && gameState.status !== "invite_only")) return;
    const poll = setInterval(async () => {
      const { data } = await supabase
        .from("matches")
        .select("*")
        .eq("id", matchId)
        .single();
      if (data && data.status !== gameState.status) {
        setGameState(prev => ({
          ...prev,
          status: data.status,
          pgn: data.pgn || prev.pgn,
          whitePlayerId: data.white_player_id,
          blackPlayerId: data.black_player_id,
          winnerId: data.winner_id ?? null,
          chatStatus: data.chat_status || prev.chatStatus,
          timeControl: data.time_control ?? prev.timeControl,
          variant: data.variant ?? prev.variant,
          initialFen: data.initial_fen ?? prev.initialFen,
          isRated: data.is_rated ?? prev.isRated,
          whiteTimeMs: data.white_time_ms ?? prev.whiteTimeMs,
          blackTimeMs: data.black_time_ms ?? prev.blackTimeMs,
          lastMoveAt: data.last_move_at ?? prev.lastMoveAt,
          updatedAt: data.updated_at ?? prev.updatedAt,
        }));
      }
    }, 2500);
    return () => clearInterval(poll);
  }, [matchId, gameState.status, supabase]);

  // Set up Realtime subscriptions (presence, broadcast, postgres_changes)
  useEffect(() => {
    if (!matchId) {
      setMyPingMs(null);
      setOpponentPingMs(null);
      myPingMsRef.current = null;
      return;
    }

    const presenceKey = currentUserId || `anon-${Math.random().toString(36).slice(2, 8)}`;
    const channel = supabase.channel(`match:${matchId}`, {
      config: {
        presence: { key: presenceKey },
        broadcast: { self: false, ack: true },
      },
    });

    channelRef.current = channel;

    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        const myId = currentUserIdRef.current;
        const presences = Object.values(state).flat() as Array<{ user_id?: string }>;
        const hasOpponent = myId
          ? presences.some((p) => p.user_id && p.user_id !== myId)
          : Object.keys(state).length > 1;

        setGameState(prev => ({
          ...prev,
          opponentOnline: hasOpponent,
        }));
      })
      .on("broadcast", { event: "move" }, ({ payload }: any) => {
        if (!payload?.pgn) return;
        setGameState(prev => ({
          ...prev,
          pgn: payload.pgn,
          latestMove: payload.latestMove,
          whiteTimeMs: typeof payload.whiteTimeMs === "number" ? payload.whiteTimeMs : prev.whiteTimeMs,
          blackTimeMs: typeof payload.blackTimeMs === "number" ? payload.blackTimeMs : prev.blackTimeMs,
          lastMoveAt: payload.lastMoveAt ?? new Date().toISOString(),
        }));
      })
      .on("broadcast", { event: "game_over" }, ({ payload }: any) => {
        if (!payload?.status) return;
        setGameState(prev => ({
          ...prev,
          status: payload.status,
          winnerId: payload.winnerId ?? null,
          gameOverReason: payload.reason ?? prev.gameOverReason,
          pgn: payload.pgn ?? prev.pgn,
        }));
      })
      .on("broadcast", { event: "draw_offer" }, () => setDrawOfferReceived(true))
      .on("broadcast", { event: "rematch_offer" }, ({ payload }: any) => {
        if (payload?.newMatchId) {
          setRematchDeclined(false);
          setRematchOfferReceived({
            newMatchId: payload.newMatchId,
            senderId: payload.senderId || "",
          });
        }
      })
      .on("broadcast", { event: "rematch_accept" }, ({ payload }: any) => {
        if (payload?.newMatchId) {
          setRematchAcceptedMatchId(payload.newMatchId);
        }
      })
      .on("broadcast", { event: "rematch_decline" }, () => {
        setRematchDeclined(true);
        setRematchOfferReceived(null);
      })
      .on("broadcast", { event: "rematch_cancel" }, () => {
        setRematchOfferReceived(null);
      })
      .on("broadcast", { event: "draw_decline" }, () => setDrawOfferReceived(false))
      .on("broadcast", { event: "chat_status" }, ({ payload }: any) => {
        if (payload?.status) {
          setGameState(prev => ({ ...prev, chatStatus: payload.status }));
        }
      })
      .on("broadcast", { event: "chat_message" }, ({ payload }: any) => {
        if (payload?.text && payload?.senderId) {
          setChatMessages(prev => [
            ...prev,
            {
              senderId: payload.senderId,
              text: payload.text,
              timestamp: payload.timestamp || Date.now(),
            },
          ]);
        }
      })
      .on("broadcast", { event: "ping_probe" }, ({ payload }: any) => {
        const myId = currentUserIdRef.current;
        if (payload?.senderId && payload.senderId !== myId && typeof payload.pingMs === "number") {
          setOpponentPingMs(payload.pingMs);
        }
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "matches",
          filter: `id=eq.${matchId}`,
        },
        (payload: any) => {
          setGameState(prev => {
            const incomingPgn = payload.new.pgn ?? prev.pgn;
            const keepPrevPgn =
              prev.status === "in_progress" &&
              payload.new.status === "in_progress" &&
              countPgnTokens(prev.pgn) > countPgnTokens(incomingPgn);

            const isAlreadyTerminal =
              prev.status === "finished" || prev.status === "abandoned" || prev.status === "aborted";
            const nextStatus =
              isAlreadyTerminal && payload.new.status === "in_progress"
                ? prev.status
                : payload.new.status;

            let nextChatStatus = payload.new.chat_status ?? prev.chatStatus;
            if (prev.chatStatus === "enabled") {
              nextChatStatus = "enabled";
            } else if (
              (prev.chatStatus === "pending_white" || prev.chatStatus === "pending_black") &&
              payload.new.chat_status === "disabled"
            ) {
              nextChatStatus = prev.chatStatus;
            }

            return {
              ...prev,
              status: nextStatus,
              pgn: keepPrevPgn ? prev.pgn : incomingPgn,
              whitePlayerId: payload.new.white_player_id,
              blackPlayerId: payload.new.black_player_id,
              winnerId: isAlreadyTerminal ? (prev.winnerId ?? payload.new.winner_id ?? null) : (payload.new.winner_id ?? null),
              chatStatus: nextChatStatus,
              timeControl: payload.new.time_control ?? prev.timeControl,
              variant: payload.new.variant ?? prev.variant,
              initialFen: payload.new.initial_fen ?? prev.initialFen,
              isRated: payload.new.is_rated ?? prev.isRated,
              whiteTimeMs: payload.new.white_time_ms ?? prev.whiteTimeMs,
              blackTimeMs: payload.new.black_time_ms ?? prev.blackTimeMs,
              lastMoveAt: payload.new.last_move_at ?? prev.lastMoveAt,
              updatedAt: payload.new.updated_at ?? prev.updatedAt,
            };
          });
        }
      );

    let pingInterval: ReturnType<typeof setInterval> | null = null;
    let initialPingTimeout: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const measureAndSharePing = async () => {
      if (cancelled || channelRef.current !== channel || channel.state !== "joined") return;
      const uid = currentUserIdRef.current;
      const t0 = performance.now();
      try {
        const status = await channel.send({
          type: "broadcast",
          event: "ping_probe",
          payload: {
            senderId: uid,
            pingMs: myPingMsRef.current,
          },
        });
        if (!cancelled && status === "ok") {
          const rtt = Math.max(1, Math.round(performance.now() - t0));
          const hadNoPing = myPingMsRef.current === null;
          myPingMsRef.current = rtt;
          setMyPingMs(rtt);
          if (hadNoPing) {
            channel.send({
              type: "broadcast",
              event: "ping_probe",
              payload: { senderId: uid, pingMs: rtt },
            }).catch(() => {});
          }
        }
      } catch {
        // ignore transient realtime probe failure
      }
    };

    channel.subscribe(async (status: any) => {
        if (status === "SUBSCRIBED") {
          const uid = currentUserIdRef.current || (await supabase.auth.getUser()).data?.user?.id;
          if (uid) {
            await channel.track({ user_id: uid });
          }
          initialPingTimeout = setTimeout(() => {
            measureAndSharePing();
          }, 250);
          pingInterval = setInterval(() => {
            measureAndSharePing();
          }, 4000);
        }
      });

    return () => {
      cancelled = true;
      if (initialPingTimeout) clearTimeout(initialPingTimeout);
      if (pingInterval) clearInterval(pingInterval);
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
      supabase.removeChannel(channel);
    };
  }, [matchId, currentUserId, supabase]);

  const sendMove = useCallback(
    (
      newPgn: string,
      latestMove?: string,
      clocks?: { whiteTimeMs: number; blackTimeMs: number }
    ) => {
      const nowIso = new Date().toISOString();
      setGameState(prev => ({
        ...prev,
        pgn: newPgn,
        latestMove,
        whiteTimeMs: clocks?.whiteTimeMs ?? prev.whiteTimeMs,
        blackTimeMs: clocks?.blackTimeMs ?? prev.blackTimeMs,
        lastMoveAt: nowIso,
      }));
      if (!channelRef.current) return;

      channelRef.current.send({
        type: "broadcast",
        event: "move",
        payload: {
          pgn: newPgn,
          latestMove,
          whiteTimeMs: clocks?.whiteTimeMs,
          blackTimeMs: clocks?.blackTimeMs,
          lastMoveAt: nowIso,
        },
      });
    },
    []
  );

  const sendGameOver = useCallback((status: MatchStatus, winnerId: string | null, reason?: string, pgn?: string) => {
    setGameState(prev => ({
      ...prev,
      status,
      winnerId,
      gameOverReason: reason ?? prev.gameOverReason,
      pgn: pgn ?? prev.pgn,
    }));
    if (!channelRef.current) return;

    channelRef.current.send({
      type: "broadcast",
      event: "game_over",
      payload: { status, winnerId, reason, pgn },
    });
  }, []);

  const sendDrawOffer = useCallback(() => {
    if (!channelRef.current) return;
    channelRef.current.send({ type: "broadcast", event: "draw_offer" });
  }, []);

  const declineDrawOffer = useCallback(() => {
    setDrawOfferReceived(false);
    if (!channelRef.current) return;
    channelRef.current.send({ type: "broadcast", event: "draw_decline" });
  }, []);

  const sendRematchOffer = useCallback(async (newMatchId: string, senderId?: string) => {
    if (!channelRef.current) return;
    await channelRef.current.send({
      type: "broadcast",
      event: "rematch_offer",
      payload: { newMatchId, senderId: senderId || currentUserIdRef.current || "" },
    });
  }, []);

  const sendRematchAccept = useCallback(async (newMatchId: string) => {
    if (!channelRef.current) return;
    await channelRef.current.send({
      type: "broadcast",
      event: "rematch_accept",
      payload: { newMatchId },
    });
  }, []);

  const sendRematchDecline = useCallback(async (newMatchId: string) => {
    setRematchOfferReceived(null);
    if (!channelRef.current) return;
    await channelRef.current.send({
      type: "broadcast",
      event: "rematch_decline",
      payload: { newMatchId },
    });
  }, []);

  const sendRematchCancel = useCallback(async (newMatchId: string) => {
    if (!channelRef.current) return;
    await channelRef.current.send({
      type: "broadcast",
      event: "rematch_cancel",
      payload: { newMatchId },
    });
  }, []);

  const sendChatStatus = useCallback((chatStatus: RealtimeMatchState["chatStatus"]) => {
    setGameState(prev => ({ ...prev, chatStatus }));
    if (!channelRef.current) return;
    channelRef.current.send({
      type: "broadcast",
      event: "chat_status",
      payload: { status: chatStatus },
    });
  }, []);

  const sendChatMessage = useCallback((text: string, senderId: string) => {
    const msg = { senderId, text, timestamp: Date.now() };
    setChatMessages(prev => [...prev, msg]);
    if (!channelRef.current) return;

    channelRef.current.send({
      type: "broadcast",
      event: "chat_message",
      payload: msg,
    });
  }, []);

  return {
    gameState,
    isLoading,
    error,
    sendMove,
    sendGameOver,
    sendChatStatus,
    chatMessages,
    sendChatMessage,
    myPingMs,
    opponentPingMs,
    drawOfferReceived,
    setDrawOfferReceived,
    sendDrawOffer,
    declineDrawOffer,
    rematchOfferReceived,
    setRematchOfferReceived,
    rematchAcceptedMatchId,
    setRematchAcceptedMatchId,
    rematchDeclined,
    setRematchDeclined,
    sendRematchOffer,
    sendRematchAccept,
    sendRematchDecline,
    sendRematchCancel,
  };
}
