"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { calculateNewRating } from "@/lib/glicko";

/**
 * Uses the join_matchmaking Postgres function to atomically find or create a match.
 */
export async function findOrCreateMatch(timeControl?: string) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    throw new Error("Must be logged in to play online.");
  }

  // Check if profile exists
  const { data: profile } = await supabase.from("profiles").select("rating").eq("id", user.id).single();
  if (!profile) {
    // Need to onboard
    return { error: "needs_onboarding" };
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
    return { error: "self_in_game", matchId: activeSelf.id, message: "You are already in another active game." };
  }

  // Call the Postgres function
  const { data: matchId, error } = await supabase.rpc("join_matchmaking", { rating_tolerance: 150.0 });
  
  if (error) {
    console.error("Matchmaking error:", error);
    throw new Error("Failed to join matchmaking queue.");
  }

  if (matchId && timeControl) {
    await supabase
      .from("matches")
      .update({ time_control: timeControl })
      .eq("id", matchId)
      .eq("white_player_id", user.id)
      .eq("status", "waiting")
      .is("time_control", null);
  }

  return { matchId };
}

/**
 * Creates an invite-only match to play with a friend.
 */
export async function createFriendMatch(
  initialPgn: string = "",
  timeControl?: string,
  variant?: string,
  initialFen?: string,
  targetFriendId?: string
) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();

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
    if (Array.isArray(statuses) && statuses.some((s: any) => s.user_id === targetFriendId && s.in_game)) {
      return {
        error: "opponent_in_game" as const,
        message: "This player is already in another game.",
      };
    }
  }

  const { data: match, error } = await supabase.from("matches").insert({
    white_player_id: user.id,
    status: "invite_only",
    pgn: initialPgn,
    time_control: timeControl,
    variant: variant,
    initial_fen: initialFen
  }).select("id").single();

  if (error) throw new Error("Failed to create friend match.");

  return { matchId: match.id };
}

export async function rejectMatch(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("matches")
    .update({ status: "abandoned" })
    .eq("id", matchId)
    .eq("status", "invite_only");
  if (error) throw new Error("Failed to reject match");
  return { success: true };
}

export async function cancelOpenMatch(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false };

  await supabase
    .from("matches")
    .update({ status: "abandoned", updated_at: new Date().toISOString() })
    .eq("id", matchId)
    .eq("white_player_id", user.id)
    .in("status", ["waiting", "invite_only"]);

  return { success: true };
}

/**
 * Joins an invite-only match as the black player.
 * Uses a SECURITY DEFINER Postgres function to bypass RLS.
 */

export async function joinFriendMatch(matchId: string) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();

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

  // Use the SECURITY DEFINER RPC to bypass RLS safely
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
 * Updates the game PGN (called from the client periodically or at the end of the game).
 * For instant UI updates, we use Supabase Realtime Broadcast.
 */
export async function syncGameState(matchId: string, pgn: string, status: string, winnerId?: string | null) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  const runUpdate = async () => {
    let query = supabase
      .from("matches")
      .update({
        pgn,
        status,
        winner_id: winnerId ?? null,
        updated_at: new Date().toISOString()
      })
      .eq("id", matchId)
      .eq("status", "in_progress");

    return query.select("id, white_player_id, black_player_id, ratings_applied");
  };

  let { data: updatedRows, error } = await runUpdate();
  if (error && /fetch failed|ECONNRESET/i.test(error.message || "")) {
    ({ data: updatedRows, error } = await runUpdate());
  }

  if (error) {
    console.error("Failed to sync game state:", error);
    return;
  }

  // If match finished or abandoned mid-game with a winner and hasn't had ratings applied yet, compute and atomically apply both players' ratings
  if ((status === "finished" || (status === "abandoned" && Boolean(winnerId))) && updatedRows && updatedRows.length > 0) {
    const match = updatedRows[0];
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
      if (winnerId === match.white_player_id) { wScore = 1; bScore = 0; }
      else if (winnerId === match.black_player_id) { wScore = 0; bScore = 1; }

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

export async function setChatStatus(matchId: string, status: "disabled" | "pending_white" | "pending_black" | "enabled") {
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
