"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { calculateNewRating } from "@/lib/glicko";
import { replayVariantGame, parsePgnData } from "@/lib/chess/variants";

export async function findOrCreateBughouseMatch(opts?: {
  timeControl?: string;
  isRated?: boolean;
}) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error("Must be logged in to play Bughouse.");

  const { data: profile } = await supabase
    .from("profiles")
    .select("rating")
    .eq("id", user.id)
    .single();
  if (!profile) return { error: "needs_onboarding" as const };

  // Prevent queuing if already in an active standard game
  const activeCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { data: activeSelf } = await supabase
    .from("matches")
    .select("id, variant")
    .eq("status", "in_progress")
    .gt("updated_at", activeCutoff)
    .or(`white_player_id.eq.${user.id},black_player_id.eq.${user.id}`)
    .limit(1)
    .maybeSingle();

  if (activeSelf?.id) {
    if (activeSelf.variant === "bughouse") {
      const { data: bhRoom } = await supabase
        .from("bughouse_matches")
        .select("id")
        .eq("status", "in_progress")
        .or(`board1_match_id.eq.${activeSelf.id},board2_match_id.eq.${activeSelf.id}`)
        .limit(1)
        .maybeSingle();
      if (bhRoom?.id) {
        return {
          error: "self_in_game" as const,
          bughouseId: bhRoom.id,
          message: "You are already in another active Bughouse match.",
        };
      }
    }
    return {
      error: "self_in_game" as const,
      matchId: activeSelf.id,
      message: "You are already in another active game.",
    };
  }

  const { data: bughouseId, error } = await supabase.rpc("join_bughouse_matchmaking", {
    p_time_control: opts?.timeControl || "5min",
    p_is_rated: opts?.isRated ?? true,
  });

  if (error) {
    console.error("join_bughouse_matchmaking error:", error);
    throw new Error("Failed to join Bughouse matchmaking.");
  }

  return { bughouseId: bughouseId as string };
}

export async function joinBughouseById(bughouseId: string) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Must be logged in.");

  const { data, error } = await supabase.rpc("join_bughouse_room", {
    p_room_id: bughouseId,
  });
  if (error) {
    return { error: "unavailable" as const, message: error.message || "Room unavailable." };
  }
  return { room: data };
}

export async function leaveBughouseQueue(bughouseId: string) {
  const supabase = await createSupabaseServerClient();
  await supabase.rpc("leave_bughouse_waiting", { p_room_id: bughouseId });
  return { success: true };
}

export async function commitBughouseMove(
  bughouseId: string,
  boardNum: 1 | 2,
  nextPgn: string,
  whiteTimeMs: number,
  blackTimeMs: number
) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };

  const { data: room } = await supabase
    .from("bughouse_matches")
    .select("*")
    .eq("id", bughouseId)
    .single();
  if (!room || room.status !== "in_progress") return { ok: false };

  const myMatchId = boardNum === 1 ? room.board1_match_id : room.board2_match_id;
  const partnerMatchId = boardNum === 1 ? room.board2_match_id : room.board1_match_id;
  if (!myMatchId || !partnerMatchId) return { ok: false };

  const onBoard =
    boardNum === 1
      ? user.id === room.player_a1 || user.id === room.player_b1
      : user.id === room.player_a2 || user.id === room.player_b2;
  if (!onBoard) return { ok: false };

  const [{ data: myMatch }, { data: partnerMatch }] = await Promise.all([
    supabase.from("matches").select("id, pgn, variant").eq("id", myMatchId).single(),
    supabase.from("matches").select("id, pgn").eq("id", partnerMatchId).single(),
  ]);

  if (!myMatch) return { ok: false };
  const prevCount = parsePgnData(myMatch.pgn || "").tokens.length;
  const validated = replayVariantGame({
    variant: "bughouse",
    pgn: nextPgn,
    partnerPgn: partnerMatch?.pgn || "",
  });
  if (validated.history.length < prevCount) return { ok: false };

  await supabase
    .from("matches")
    .update({
      pgn: nextPgn,
      white_time_ms: Math.max(0, Math.round(whiteTimeMs)),
      black_time_ms: Math.max(0, Math.round(blackTimeMs)),
      last_move_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", myMatchId)
    .eq("status", "in_progress");

  return { ok: true };
}

export async function syncBughouseGameOver(args: {
  bughouseId: string;
  boardNum: 1 | 2;
  status: "finished" | "abandoned" | "aborted";
  winningTeam: "A" | "B" | "draw";
  winReason: string;
  boardPgn: string;
}) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { data: room } = await supabase
    .from("bughouse_matches")
    .select("*")
    .eq("id", args.bughouseId)
    .single();

  if (!room || room.status !== "in_progress") return;
  if (
    user.id !== room.player_a1 &&
    user.id !== room.player_a2 &&
    user.id !== room.player_b1 &&
    user.id !== room.player_b2
  ) {
    return;
  }

  const targetMatchId = args.boardNum === 1 ? room.board1_match_id : room.board2_match_id;
  const otherMatchId = args.boardNum === 1 ? room.board2_match_id : room.board1_match_id;

  // Verify board outcome against variant rules when natural end
  const partnerId = otherMatchId;
  const { data: partnerMatch } = partnerId
    ? await supabase.from("matches").select("pgn").eq("id", partnerId).single()
    : { data: null };

  const verifiedBoard = replayVariantGame({
    variant: "bughouse",
    pgn: args.boardPgn,
    partnerPgn: partnerMatch?.pgn || "",
  });

  let finalTeam: "A" | "B" | "draw" = args.winningTeam;
  let finalReason = args.winReason;

  if (verifiedBoard.isGameOver) {
    if (verifiedBoard.winnerColor === "draw") {
      finalTeam = "draw";
    } else if (args.boardNum === 1) {
      // Board 1: White is A1 (Team A), Black is B1 (Team B)
      finalTeam = verifiedBoard.winnerColor === "w" ? "A" : "B";
    } else {
      // Board 2: White is B2 (Team B), Black is A2 (Team A)
      finalTeam = verifiedBoard.winnerColor === "b" ? "A" : "B";
    }
    if (verifiedBoard.gameOverReason) {
      finalReason = verifiedBoard.gameOverReason;
    }
  }
  if (args.status === "aborted") {
    finalTeam = "draw";
    finalReason = "Game Aborted";
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRoom, error: roomErr } = await supabase
    .from("bughouse_matches")
    .update({
      status: args.status,
      winning_team: finalTeam,
      win_reason: finalReason,
      ended_by_board: args.boardNum,
      updated_at: nowIso,
    })
    .eq("id", args.bughouseId)
    .eq("status", "in_progress")
    .select("*")
    .single();

  if (roomErr || !updatedRoom) return;

  // Close both linked matches rows so players are immediately free for next matches
  if (targetMatchId) {
    await supabase
      .from("matches")
      .update({
        status: args.status,
        pgn: args.boardPgn,
        updated_at: nowIso,
      })
      .eq("id", targetMatchId)
      .eq("status", "in_progress");
  }
  if (otherMatchId) {
    await supabase
      .from("matches")
      .update({ status: args.status, updated_at: nowIso })
      .eq("id", otherMatchId)
      .eq("status", "in_progress");
  }

  // Apply 2v2 team Glicko-2 rating adjustments when rated & finished/abandoned
  if (
    (args.status === "finished" || args.status === "abandoned") &&
    updatedRoom.is_rated &&
    !updatedRoom.ratings_applied &&
    updatedRoom.player_a1 &&
    updatedRoom.player_a2 &&
    updatedRoom.player_b1 &&
    updatedRoom.player_b2
  ) {
    const ids = [
      updatedRoom.player_a1,
      updatedRoom.player_a2,
      updatedRoom.player_b1,
      updatedRoom.player_b2,
    ];
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, rating, rd, volatility")
      .in("id", ids);

    const byId = new Map((profs || []).map((p: any) => [p.id, p]));
    const pA1 = byId.get(updatedRoom.player_a1);
    const pA2 = byId.get(updatedRoom.player_a2);
    const pB1 = byId.get(updatedRoom.player_b1);
    const pB2 = byId.get(updatedRoom.player_b2);

    if (pA1 && pA2 && pB1 && pB2) {
      const teamAAvg = {
        rating: (pA1.rating + pA2.rating) / 2,
        rd: (pA1.rd + pA2.rd) / 2,
        vol: (pA1.volatility + pA2.volatility) / 2,
      };
      const teamBAvg = {
        rating: (pB1.rating + pB2.rating) / 2,
        rd: (pB1.rd + pB2.rd) / 2,
        vol: (pB1.volatility + pB2.volatility) / 2,
      };
      const scoreA = finalTeam === "A" ? 1 : finalTeam === "B" ? 0 : 0.5;
      const scoreB = 1 - scoreA;

      const nA1 = calculateNewRating({ rating: pA1.rating, rd: pA1.rd, vol: pA1.volatility }, teamBAvg, scoreA);
      const nA2 = calculateNewRating({ rating: pA2.rating, rd: pA2.rd, vol: pA2.volatility }, teamBAvg, scoreA);
      const nB1 = calculateNewRating({ rating: pB1.rating, rd: pB1.rd, vol: pB1.volatility }, teamAAvg, scoreB);
      const nB2 = calculateNewRating({ rating: pB2.rating, rd: pB2.rd, vol: pB2.volatility }, teamAAvg, scoreB);

      await supabase.rpc("apply_bughouse_ratings", {
        p_room_id: args.bughouseId,
        p_a1_rating: nA1.rating, p_a1_rd: nA1.rd, p_a1_vol: nA1.vol,
        p_a2_rating: nA2.rating, p_a2_rd: nA2.rd, p_a2_vol: nA2.vol,
        p_b1_rating: nB1.rating, p_b1_rd: nB1.rd, p_b1_vol: nB1.vol,
        p_b2_rating: nB2.rating, p_b2_rd: nB2.rd, p_b2_vol: nB2.vol,
      });
    }
  }
}
