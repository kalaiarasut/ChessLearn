import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{2,32}$/;

function normalizeChesscomUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (!USERNAME_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const metadataUsername =
    typeof user.user_metadata?.chesscom_username === "string"
      ? user.user_metadata.chesscom_username
      : null;

  const { data, error } = await supabase
    .from("user_preferences")
    .select("chesscom_username")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    // Column may not yet exist if migration hasn't been pushed; fall back to user metadata.
    return NextResponse.json({ username: metadataUsername });
  }

  return NextResponse.json({
    username: data?.chesscom_username ?? metadataUsername,
  });
}

export async function PUT(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { username?: unknown };
  try {
    body = (await request.json()) as { username?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const normalized = normalizeChesscomUsername(body.username);
  if (normalized === null) {
    return NextResponse.json(
      { error: "Invalid Chess.com username. Use 2-32 letters, numbers, _ or -." },
      { status: 400 }
    );
  }

  const storedValue = normalized === "" ? null : normalized;

  const { error: prefError } = await supabase.from("user_preferences").upsert(
    {
      user_id: user.id,
      chesscom_username: storedValue,
    },
    { onConflict: "user_id" }
  );

  // Always mirror in auth user_metadata as a resilient fallback if the column isn't migrated yet.
  const { error: metaError } = await supabase.auth.updateUser({
    data: { chesscom_username: storedValue },
  });

  if (prefError && metaError) {
    return NextResponse.json({ error: prefError.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, username: storedValue });
}
