import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  normalizeReplayEntry,
  REPLAY_ARCHIVE_MAX_ITEMS,
  type ReplayArchiveEntry,
} from "@/lib/replay-archive";

function normalizeReplayArchive(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(normalizeReplayEntry)
    .filter((entry): entry is ReplayArchiveEntry => entry !== null)
    .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
    .slice(0, REPLAY_ARCHIVE_MAX_ITEMS);
}

async function getAuthenticatedContext() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new Error("Unauthorized");
  }

  return { supabase, user };
}

export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedContext();
    const { data, error } = await supabase
      .from("user_bot_replays")
      .select("payload")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(REPLAY_ARCHIVE_MAX_ITEMS);

    if (error) {
      throw new Error(error.message);
    }

    return NextResponse.json({
      entries: normalizeReplayArchive((data ?? []).map((row) => row.payload)),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load bot replays.";
    const status = message === "Unauthorized" ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PUT(request: Request) {
  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const entries = normalizeReplayArchive((payload as { entries?: unknown })?.entries);

  try {
    const { supabase, user } = await getAuthenticatedContext();
    const { error: deleteError } = await supabase.from("user_bot_replays").delete().eq("user_id", user.id);
    if (deleteError) {
      throw new Error(deleteError.message);
    }

    if (entries.length > 0) {
      const rows = entries.map((entry) => ({
        user_id: user.id,
        replay_id: entry.id,
        created_at: entry.createdAt,
        payload: entry,
      }));
      const { error: insertError } = await supabase.from("user_bot_replays").insert(rows);
      if (insertError) {
        throw new Error(insertError.message);
      }
    }

    return NextResponse.json({ ok: true, entries });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to save bot replays.";
    const status = message === "Unauthorized" ? 401 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
