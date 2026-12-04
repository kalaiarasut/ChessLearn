"use client";

import { useState, useEffect, useCallback } from "react";
import { Search, UserPlus, Play, Check, Link as LinkIcon } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { sendFriendRequest, acceptFriendRequest } from "@/app/actions/friends";

export type SocialProfile = {
  id: string;
  username: string;
  rating: number;
};

export type SocialDataSnapshot = {
  friends: any[];
  pendingRequests: any[];
  sentRequests: any[];
  activeFriendIds: string[];
};

const getSocialCacheKey = (userId: string) => `ChessLearn.socialCache.v1.${userId}`;

export function readCachedSocialData(userId: string): SocialDataSnapshot | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(getSocialCacheKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.friends)) {
      return {
        friends: parsed.friends,
        pendingRequests: Array.isArray(parsed.pendingRequests) ? parsed.pendingRequests : [],
        sentRequests: Array.isArray(parsed.sentRequests) ? parsed.sentRequests : [],
        activeFriendIds: Array.isArray(parsed.activeFriendIds) ? parsed.activeFriendIds : [],
      };
    }
  } catch {}
  return null;
}

export async function fetchSocialSnapshot(currentUserId: string): Promise<SocialDataSnapshot | null> {
  const supabase = createSupabaseBrowserClient();
  const { data, error } = await supabase
    .from("friendships")
    .select("user_id, friend_id, status, created_at")
    .or(`user_id.eq.${currentUserId},friend_id.eq.${currentUserId}`);

  if (error || !data) return null;

  const accepted = data.filter((f: any) => f.status === "accepted");
  const pendingReceived = data.filter((f: any) => f.status === "pending" && f.friend_id === currentUserId);
  const pendingSent = data.filter((f: any) => f.status === "pending" && f.user_id === currentUserId);

  const neededProfileIds = new Set<string>();
  accepted.forEach((f: any) => neededProfileIds.add(f.user_id === currentUserId ? f.friend_id : f.user_id));
  pendingReceived.forEach((f: any) => neededProfileIds.add(f.user_id));
  pendingSent.forEach((f: any) => neededProfileIds.add(f.friend_id));

  if (neededProfileIds.size === 0) {
    const emptySnapshot: SocialDataSnapshot = {
      friends: [],
      pendingRequests: [],
      sentRequests: [],
      activeFriendIds: [],
    };
    try {
      window.localStorage.setItem(getSocialCacheKey(currentUserId), JSON.stringify(emptySnapshot));
    } catch {}
    return emptySnapshot;
  }

  const ids = Array.from(neededProfileIds);
  const [{ data: profilesData }, { data: activeData }] = await Promise.all([
    supabase.from("profiles").select("id, username, rating").in("id", ids),
    supabase.rpc("get_players_in_active_game", { p_user_ids: ids }),
  ]);

  if (!profilesData) return null;
  const profileMap = new Map(profilesData.map((p: any) => [p.id, p]));
  const activeIds = Array.isArray(activeData)
    ? activeData.filter((row: any) => row.in_game).map((row: any) => row.user_id)
    : [];

  const snapshot: SocialDataSnapshot = {
    friends: accepted
      .map((f: any) => {
        const otherId = f.user_id === currentUserId ? f.friend_id : f.user_id;
        return { ...f, friendProfile: profileMap.get(otherId) };
      })
      .filter((f: any) => f.friendProfile),
    pendingRequests: pendingReceived
      .map((f: any) => ({ ...f, senderProfile: profileMap.get(f.user_id) }))
      .filter((f: any) => f.senderProfile),
    sentRequests: pendingSent
      .map((f: any) => ({ ...f, receiverProfile: profileMap.get(f.friend_id) }))
      .filter((f: any) => f.receiverProfile),
    activeFriendIds: activeIds,
  };

  try {
    window.localStorage.setItem(getSocialCacheKey(currentUserId), JSON.stringify(snapshot));
  } catch {}

  return snapshot;
}

export default function PlayersTab({
  currentUserId,
  onInviteFriend,
  initialSocialData,
  onSocialDataLoaded,
}: {
  currentUserId: string | null;
  onInviteFriend: (friend: SocialProfile) => void;
  initialSocialData?: SocialDataSnapshot | null;
  onSocialDataLoaded?: (snapshot: SocialDataSnapshot) => void;
}) {
  const cachedOnMount = initialSocialData ?? (currentUserId ? readCachedSocialData(currentUserId) : null);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SocialProfile[]>([]);
  const [friends, setFriends] = useState<any[]>(cachedOnMount?.friends ?? []);
  const [pendingRequests, setPendingRequests] = useState<any[]>(cachedOnMount?.pendingRequests ?? []);
  const [sentRequests, setSentRequests] = useState<any[]>(cachedOnMount?.sentRequests ?? []);
  const [activeFriendIds, setActiveFriendIds] = useState<Set<string>>(
    () => new Set(cachedOnMount?.activeFriendIds ?? [])
  );
  const [isInitialLoading, setIsInitialLoading] = useState(!cachedOnMount);
  const [isSearching, setIsSearching] = useState(false);
  const [addingFriendId, setAddingFriendId] = useState<string | null>(null);
  const [acceptingFriendId, setAcceptingFriendId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const supabase = createSupabaseBrowserClient();

  const applySnapshot = useCallback(
    (snapshot: SocialDataSnapshot) => {
      setFriends(snapshot.friends);
      setPendingRequests(snapshot.pendingRequests);
      setSentRequests(snapshot.sentRequests);
      setActiveFriendIds(new Set(snapshot.activeFriendIds));
      setIsInitialLoading(false);
      onSocialDataLoaded?.(snapshot);
    },
    [onSocialDataLoaded]
  );

  const loadSocialData = useCallback(async () => {
    if (!currentUserId) {
      return;
    }
    const snapshot = await fetchSocialSnapshot(currentUserId);
    if (snapshot) {
      applySnapshot(snapshot);
    } else {
      setIsInitialLoading(false);
    }
  }, [currentUserId, applySnapshot]);

  useEffect(() => {
    if (initialSocialData) {
      applySnapshot(initialSocialData);
    } else if (currentUserId) {
      const cached = readCachedSocialData(currentUserId);
      if (cached) {
        applySnapshot(cached);
      }
    }
  }, [currentUserId, initialSocialData, applySnapshot]);

  useEffect(() => {
    loadSocialData();
    const channel = supabase
      .channel("friendships_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, () => {
        loadSocialData();
      })
      .subscribe();

    const interval = setInterval(() => {
      loadSocialData();
    }, 10000);

    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [currentUserId, loadSocialData, supabase]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setIsSearching(true);
      const { data, error } = await supabase.rpc("search_profiles", { search_term: searchQuery });
      if (!error && data) {
        setSearchResults(data.filter((p: SocialProfile) => p.id !== currentUserId));
      }
      setIsSearching(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, currentUserId, supabase]);

  const handleAddFriend = async (friendId: string) => {
    try {
      setAddingFriendId(friendId);
      await sendFriendRequest(friendId);
      await loadSocialData();
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : "Failed to send request");
    } finally {
      setAddingFriendId(null);
    }
  };

  const handleAcceptRequest = async (friendId: string) => {
    try {
      setAcceptingFriendId(friendId);
      await acceptFriendRequest(friendId);
      await loadSocialData();
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : "Failed to accept request");
    } finally {
      setAcceptingFriendId(null);
    }
  };

  return (
    <div className="flex flex-col h-full gap-6 overflow-hidden max-h-full pb-4 px-2">
      <div className="flex flex-col gap-3 shrink-0">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold text-[var(--text-muted)] uppercase tracking-wider">Search Players</h2>
          <button
            onClick={() => {
              if (currentUserId) {
                const url = window.location.origin + window.location.pathname + "?tab=players&inviteUser=" + currentUserId;
                navigator.clipboard.writeText(url);
                setCopiedLink(true);
                setTimeout(() => setCopiedLink(false), 2000);
              }
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-alt)] hover:bg-[var(--surface-hover)] border border-[var(--border)] transition-colors text-xs font-bold text-[var(--text-primary)]"
            title="Copy link to your profile"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-[var(--cta-bg)]" /> : <LinkIcon className="w-3.5 h-3.5" />}
            {copiedLink ? "Copied!" : "Invite Link"}
          </button>
        </div>
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
          <input
            type="text"
            placeholder="Search by username..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl py-3 pl-10 pr-4 text-sm font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] placeholder:font-normal focus:outline-none focus:border-[var(--cta-bg)] transition-colors"
          />
        </div>

        {searchQuery.trim() && (
          <div className="bg-[var(--surface-alt)] border border-[var(--border)] rounded-xl overflow-y-auto max-h-[200px]">
            {isSearching ? (
              <div className="p-4 text-center text-[var(--text-muted)] text-sm">Searching...</div>
            ) : searchResults.length > 0 ? (
              searchResults.map(profile => {
                const isFriend = friends.some((f: any) => f.friendProfile?.id === profile.id);
                const isSent = sentRequests.some((f: any) => f.receiverProfile?.id === profile.id);

                return (
                  <div key={profile.id} className="flex items-center justify-between px-2 py-1.5 border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface-hover)] transition-colors">
                    <div>
                      <div className="font-bold text-[13px] leading-tight text-[var(--text-primary)]">{profile.username}</div>
                      <div className="text-xs text-[var(--text-secondary)]">Rating: {Math.round(profile.rating)}</div>
                    </div>
                    {isFriend ? (
                      <span className="text-xs text-[var(--text-muted)] font-semibold flex items-center gap-1"><Check className="w-4 h-4" /> Friends</span>
                    ) : isSent ? (
                      <span className="text-xs text-[var(--text-muted)] font-semibold flex items-center gap-1"><Check className="w-4 h-4" /> Requested</span>
                    ) : (
                      <button
                        onClick={() => handleAddFriend(profile.id)}
                        disabled={addingFriendId === profile.id}
                        className="p-2 rounded-lg bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-hover)] transition-colors disabled:opacity-50"
                        title="Add Friend"
                      >
                        {addingFriendId === profile.id ? (
                          <div className="w-4 h-4 border-2 border-t-transparent border-[var(--text-primary)] rounded-full animate-spin" />
                        ) : (
                          <UserPlus className="w-4 h-4 text-[var(--text-primary)]" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="p-4 text-center text-[var(--text-muted)] text-sm">No players found</div>
            )}
          </div>
        )}
      </div>

      <div className="h-[1px] w-full bg-[var(--border)] shrink-0" />

      <div className="flex flex-col gap-3 flex-1 overflow-y-auto pr-1">
        {pendingRequests.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider">Friend Requests</h3>
            {pendingRequests.map(req => (
              <div key={req.user_id} className="flex items-center justify-between px-2 py-1.5 bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg shadow-sm">
                <div>
                  <div className="font-bold text-[13px] leading-tight text-[var(--text-primary)]">{req.senderProfile.username}</div>
                  <div className="text-xs text-[var(--text-secondary)]">Rating: {Math.round(req.senderProfile.rating)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleAcceptRequest(req.user_id)}
                    disabled={acceptingFriendId === req.user_id}
                    className="p-2 rounded-lg bg-[var(--cta-bg)] hover:brightness-110 transition-colors text-[var(--cta-text)] disabled:opacity-50"
                  >
                    {acceptingFriendId === req.user_id ? (
                      <div className="w-4 h-4 border-2 border-t-transparent border-white rounded-full animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 pb-4">
          <h3 className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider">My Friends</h3>
          {isInitialLoading && friends.length === 0 ? (
            <div className="flex flex-col gap-2">
              {[0, 1].map((idx) => (
                <div key={idx} className="h-12 rounded-lg bg-[var(--surface-alt)] border border-[var(--border)] animate-pulse" />
              ))}
            </div>
          ) : friends.length === 0 ? (
            <div className="p-4 text-center border border-dashed border-[var(--border)] rounded-xl text-[var(--text-muted)] text-sm">
              You haven&apos;t added any friends yet. Use the search bar above to find players!
            </div>
          ) : (
            friends.map(friend => {
              const isFriendInGame = activeFriendIds.has(friend.friendProfile.id);
              return (
                <div
                  key={friend.friendProfile.id}
                  className="flex items-center justify-between px-2 py-1.5 bg-[var(--surface-alt)] border border-[var(--border)] rounded-lg shadow-sm hover:border-[var(--cta-bg)] transition-colors cursor-pointer group"
                  onClick={() => onInviteFriend(friend.friendProfile)}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-full bg-[var(--surface)] flex items-center justify-center font-bold text-[13px] text-[var(--text-primary)]">
                      {friend.friendProfile.username.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[13px] leading-tight text-[var(--text-primary)]">{friend.friendProfile.username}</span>
                        {isFriendInGame && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 text-[10px] font-bold">
                            In Game
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">Rating: {Math.round(friend.friendProfile.rating)}</div>
                    </div>
                  </div>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all font-bold text-sm ${
                      isFriendInGame
                        ? "bg-amber-500/15 text-amber-500"
                        : "bg-[var(--surface)] group-hover:bg-[var(--cta-bg)] group-hover:text-[var(--cta-text)] text-[var(--text-primary)]"
                    }`}
                  >
                    <Play className="w-3.5 h-3.5" />
                    {isFriendInGame ? "In Game" : "Play"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
