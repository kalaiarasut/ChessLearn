"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { calculateNewRating } from "@/lib/glicko";
import { replayVariantGame, parsePgnData, generateChess960Fen } from "@/lib/chess/variants";

export interface MatchmakingOptions {
  timeControl?: string;
  variant?: string;
  isRated?: boolean;
  ratingMin?: number | null;
  ratingMax?: number | null;
  colorPref?: "random" | "white" | "black";
  tolerance?: number;
}

function parseTimeControlMs(tc?: string | null): number {
  if (!tc) return 10 * 60 * 1000;
  const minMatch = tc.match(/^(\d+)min$/);
  if (minMatch) return parseInt(minMatch[1], 10) * 60 * 1000;
  const incMatch = tc.match(/^(\d+)\|(\d+)$/);
  if (incMatch) return parseInt(incMatch[1], 10) * 60 * 1000;
  const secMatch = tc.match(/^(\d+)s$/);
  if (secMatch) return parseInt(secMatch[1], 10) * 1000;
  const dayMatch = tc.match(/^(\d+)d$/);
  if (dayMatch) return parseInt(dayMatch[1], 10) * 86400 * 1000;
  return 10 * 60 * 1000;
}

/**
 * Joins or creates a matchmaking queue entry strictly matching time control, variant,
 * rated status, rating window, and player color preference.
 */
export async function findOrCreateMatch(
  input?: string | MatchmakingOptions
) {
  const opts: MatchmakingOptions =
    typeof input === "string" ? { timeControl: input } : input ?? {};

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Must be logged in to play online.");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("rating")
    .eq("id", user.id)
    .single();

  if (!profile) {
    return { error: "needs_onboarding" as const };
  }

  // Prevent joining/creating a new match if already in an active in-progress match
  const activeCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: activeSelf } = await supabase
    .from("matches")
    .select("id")
    .eq("status", "in_progress")
    .gt("updated_at", activeCutoff)
    .or(`white_player_id.eq.${user.id},black_player_id.eq.${user.id}`)
    .limit(1)
    .maybeSingle();

  if (activeSelf?.id) {
    return {
      error: "self_in_game" as const,
      matchId: activeSelf.id,
      message: "You are already in another active game.",
    };
  }

  const timeControl = opts.timeControl || "10min";
  const variant = opts.variant || "standard";
  const isRated = opts.isRated ?? true;
  const colorPref = opts.colorPref ?? "random";

  const { data: matchId, error } = await supabase.rpc("join_matchmaking", {
    rating_tolerance: opts.tolerance ?? null,
    p_time_control: timeControl,
    p_variant: variant,
    p_is_rated: isRated,
    p_rating_min: opts.ratingMin ?? null,
    p_rating_max: opts.ratingMax ?? null,
    p_color_pref: colorPref,
  });

  if (error) {
    console.error("Matchmaking error:", error);
    throw new Error("Failed to join matchmaking queue.");
  }

  // If creator queued a public Chess960 match, seed an official randomized Chess960 FEN while waiting
  if (matchId && variant === "chess960") {
    const c960Fen = generateChess960Fen();
    await supabase
      .from("matches")
      .update({
        initial_fen: c960Fen,
        pgn: `[Variant "chess960"]\n[FEN "${c960Fen}"]\n[SetUp "1"]\n\n`,
      })
      .eq("id", matchId)
      .eq("status", "waiting")
      .is("initial_fen", null);
  }

  return { matchId: matchId as string };
}

/**
 * Checks whether a waiting matchmaking room has transitioned to in_progress or been paired.
 */
export async function checkMatchmakingStatus(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("matches")
    .select("id, status, white_player_id, black_player_id")
    .eq("id", matchId)
    .single();
  return data ?? null;
}

/**
 * Creates an invite-only match to play with a friend.
 */
export async function createFriendMatch(
  initialPgn: string = "",
  timeControl?: string,
  variant?: string,
  initialFen?: string,
  targetFriendId?: string,
  isRated: boolean = true,
  colorPref: "random" | "white" | "black" = "random"
) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error("Must be logged in.");

  const activeCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: activeSelf } = await supabase
    .from("matches")
    .select("id")
    .eq("status", "in_progress")
    .gt("updated_at", activeCutoff)
    .or(`white_player_id.eq.${user.id},black_player_id.eq.${user.id}`)
    .limit(1)
    .maybeSingle();

  if (activeSelf?.id) {
    return {
      error: "self_in_game" as const,
      activeMatchId: activeSelf.id,
      message: "You are already in another active game.",
    };
  }

  if (targetFriendId) {
    const { data: statuses } = await supabase.rpc("get_players_in_active_game", {
      p_user_ids: [targetFriendId],
    });
    if (
      Array.isArray(statuses) &&
      statuses.some((s: any) => s.user_id === targetFriendId && s.in_game)
    ) {
      return {
        error: "opponent_in_game" as const,
        message: "This player is already in another game.",
      };
    }
  }

  const initMs = parseTimeControlMs(timeControl || "10min");

  const { data: match, error } = await supabase
    .from("matches")
    .insert({
      white_player_id: user.id,
      status: "invite_only",
      pgn: initialPgn,
      time_control: timeControl || "10min",
      variant: variant || "standard",
      initial_fen: initialFen,
      is_rated: isRated,
      creator_color_pref: colorPref,
      white_time_ms: initMs,
      black_time_ms: initMs,
    })
    .select("id")
    .single();

  if (error) throw new Error("Failed to create friend match.");

  return { matchId: match.id };
}

export async function rejectMatch(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("matches")
    .update({ status: "abandoned", updated_at: new Date().toISOString() })
    .eq("id", matchId)
    .eq("status", "invite_only");
  if (error) throw new Error("Failed to reject match");
  return { success: true };
}

export async function cancelOpenMatch(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false };

  await supabase
    .from("matches")
    .update({ status: "abandoned", updated_at: new Date().toISOString() })
    .eq("id", matchId)
    .or(`white_player_id.eq.${user.id},black_player_id.eq.${user.id}`)
    .in("status", ["waiting", "invite_only"]);

  return { success: true };
}

/**
 * Joins an invite-only match as the second player (honoring creator color preference).
 */
export async function joinFriendMatch(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error("Must be logged in.");

  const activeCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: activeSelf } = await supabase
    .from("matches")
    .select("id")
    .eq("status", "in_progress")
    .gt("updated_at", activeCutoff)
    .neq("id", matchId)
    .or(`white_player_id.eq.${user.id},black_player_id.eq.${user.id}`)
    .limit(1)
    .maybeSingle();

  if (activeSelf?.id) {
    return {
      success: false,
      error: "self_in_game" as const,
      activeMatchId: activeSelf.id,
      message: "You are already in another active game.",
    };
  }

  const { error } = await supabase.rpc("join_invite_match", { match_id: matchId });

  if (error) {
    console.error("joinFriendMatch error:", error);
    return {
      success: false,
      error: "unavailable" as const,
      message: "This match invitation is no longer available.",
    };
  }

  return { success: true };
}

/**
 * Persists a validated online move and server clock snapshot on each move so refreshes
 * and disconnects preserve exact board + clock state.
 */
export async function commitOnlineMove(
  matchId: string,
  pgn: string,
  whiteTimeMs: number,
  blackTimeMs: number
) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  const { data: match } = await supabase
    .from("matches")
    .select("id, status, variant, initial_fen, pgn, white_player_id, black_player_id")
    .eq("id", matchId)
    .single();

  if (!match || match.status !== "in_progress") return { ok: false };
  if (match.white_player_id !== user.id && match.black_player_id !== user.id) {
    return { ok: false };
  }

  const prevCount = parsePgnData(match.pgn || "").tokens.length;
  const nextSnapshot = replayVariantGame({
    variant: match.variant,
    initialFen: match.initial_fen,
    pgn,
  });

  // Require valid forward progression under the active variant rules
  if (nextSnapshot.history.length < prevCount) {
    return { ok: false };
  }

  await supabase
    .from("matches")
    .update({
      pgn,
      white_time_ms: Math.max(0, Math.round(whiteTimeMs)),
      black_time_ms: Math.max(0, Math.round(blackTimeMs)),
      last_move_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", matchId)
    .eq("status", "in_progress");

  return { ok: true };
}

/**
 * Finalizes or syncs terminal match state (resignation, checkmate, variant win, timeout,
 * abandonment, or move-1 abort) and atomically applies Glicko-2 ratings for rated matches.
 */
export async function syncGameState(
  matchId: string,
  pgn: string,
  status: string,
  winnerId?: string | null
) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: existingMatch } = await supabase
    .from("matches")
    .select("id, status, variant, initial_fen, white_player_id, black_player_id, is_rated")
    .eq("id", matchId)
    .single();

  if (!existingMatch || existingMatch.status !== "in_progress") return;
  if (
    existingMatch.white_player_id !== user.id &&
    existingMatch.black_player_id !== user.id
  ) {
    return;
  }

  // Server-verify natural variant/standard game-over winner if the game ended by board rules
  const replayed = replayVariantGame({
    variant: existingMatch.variant,
    initialFen: existingMatch.initial_fen,
    pgn,
  });
  let verifiedWinnerId = winnerId ?? null;
  if (replayed.isGameOver) {
    if (replayed.winnerColor === "w") verifiedWinnerId = existingMatch.white_player_id;
    else if (replayed.winnerColor === "b") verifiedWinnerId = existingMatch.black_player_id;
    else if (replayed.winnerColor === "draw") verifiedWinnerId = null;
  }
  if (status === "aborted") {
    verifiedWinnerId = null;
  }

  const runUpdate = async () => {
    return supabase
      .from("matches")
      .update({
        pgn,
        status,
        winner_id: verifiedWinnerId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", matchId)
      .eq("status", "in_progress")
      .select("id, white_player_id, black_player_id, ratings_applied, is_rated");
  };

  let { data: updatedRows, error } = await runUpdate();
  if (error && /fetch failed|ECONNRESET/i.test(error.message || "")) {
    ({ data: updatedRows, error } = await runUpdate());
  }

  if (error) {
    console.error("Failed to sync game state:", error);
    return;
  }

  // Only rated finished or mid-game abandoned matches update Glicko-2 ratings (never casual or aborted)
  if (
    (status === "finished" || (status === "abandoned" && Boolean(verifiedWinnerId))) &&
    updatedRows &&
    updatedRows.length > 0
  ) {
    const match = updatedRows[0];
    if (match.is_rated === false) return;
    if (!match.white_player_id || !match.black_player_id || match.ratings_applied) return;

    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, rating, rd, volatility")
      .in("id", [match.white_player_id, match.black_player_id]);

    const wProfile = profiles?.find((p: any) => p.id === match.white_player_id);
    const bProfile = profiles?.find((p: any) => p.id === match.black_player_id);

    if (wProfile && bProfile) {
      let wScore = 0.5;
      let bScore = 0.5;
      if (verifiedWinnerId === match.white_player_id) {
        wScore = 1;
        bScore = 0;
      } else if (verifiedWinnerId === match.black_player_id) {
        wScore = 0;
        bScore = 1;
      }

      const wParams = { rating: wProfile.rating, rd: wProfile.rd, vol: wProfile.volatility };
      const bParams = { rating: bProfile.rating, rd: bProfile.rd, vol: bProfile.volatility };

      const newW = calculateNewRating(wParams, bParams, wScore);
      const newB = calculateNewRating(bParams, wParams, bScore);

      const { error: rpcError } = await supabase.rpc("apply_match_ratings", {
        p_match_id: matchId,
        p_white_rating: newW.rating,
        p_white_rd: newW.rd,
        p_white_vol: newW.vol,
        p_black_rating: newB.rating,
        p_black_rd: newB.rd,
        p_black_vol: newB.vol,
      });

      if (rpcError) {
        console.error("Failed to apply match ratings:", rpcError);
      }
    }
  }
}

export async function setChatStatus(
  matchId: string,
  status: "disabled" | "pending_white" | "pending_black" | "enabled"
) {
  const supabase = await createSupabaseServerClient();
  let query = supabase.from("matches").update({ chat_status: status }).eq("id", matchId);
  if (status === "pending_white" || status === "pending_black") {
    query = query.eq("chat_status", "disabled");
  } else if (status === "enabled") {
    query = query.in("chat_status", ["disabled", "pending_white", "pending_black"]);
  } else if (status === "disabled") {
    query = query.in("chat_status", ["pending_white", "pending_black", "enabled"]);
  }
  const { error } = await query;
  if (error) throw new Error("Failed to update chat status.");
  return { success: true };
}
