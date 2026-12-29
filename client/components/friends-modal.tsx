"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Link as LinkIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import Modal from "@/components/ui/modal";
import {
  createInviteLink,
  createFriendRequest,
  respondFriendRequest,
  getUserProfile,
  searchUsers,
} from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { useFriendsStore } from "@/stores/friends-store";
import UserAvatar from "@/components/user-avatar";
import UserProfileModal from "./user-profile-modal";

interface FriendsModalProps {
  onClose: () => void;
  onSelectTrip?: (tripId: number) => void;
}

interface Person {
  id: number;
  name?: string | null;
  image?: string | null;
  bio?: string | null;
}

function PersonRow({ person, onOpen, children }: { person: Person; onOpen: () => void; children?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <button type="button" onClick={onOpen} className="group flex min-w-0 flex-1 items-center gap-3 text-left">
        <UserAvatar name={person.name} image={person.image} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium group-hover:underline">{person.name ?? "Unknown"}</span>
          {person.bio && <span className="block truncate text-xs text-muted-foreground">{person.bio}</span>}
        </span>
      </button>
      {children && <div className="flex flex-shrink-0 items-center gap-1 text-xs text-muted-foreground">{children}</div>}
    </li>
  );
}

function PeopleSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul>{children}</ul>
    </section>
  );
}

export default function FriendsModal({ onClose, onSelectTrip }: FriendsModalProps) {
  const { incoming, outgoing, accepted, loaded, refresh } = useFriendsStore();
  const currentUserId = useAuthStore((s) => s.user?.user_id ?? null);

  const [searchQuery, setSearchQuery] = useState("");
  // null while there is nothing to show yet.
  const [searchResults, setSearchResults] = useState<any[] | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteState, setInviteState] = useState<"idle" | "copied" | "blocked">("idle");
  const [selectedProfile, setSelectedProfile] = useState<any | null>(null);
  const activeProfileRequestIdRef = useRef(0);

  const query = searchQuery.trim();
  const isSearching = query.length >= 2;

  useEffect(() => {
    if (!loaded) refresh().catch(() => setError("Couldn't load your friends. Try again."));
  }, [loaded, refresh]);

  // Ready before the click: browsers only allow copying straight after one.
  useEffect(() => {
    const base = `${window.location.origin}/signup`;
    createInviteLink()
      .then((r) => setInviteLink(r?.invite?.invite_token ? `${base}?invite=${r.invite.invite_token}` : base))
      .catch(() => setInviteLink(base));
  }, []);

  useEffect(() => {
    setSearchResults(null);
    if (query.length < 2) return;
    let stale = false;
    const id = setTimeout(async () => {
      try {
        const res = await searchUsers(query);
        if (!stale) setSearchResults(res.users || []);
      } catch {
        if (!stale) setError("Couldn't search right now. Try again.");
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(id);
    };
  }, [query]);

  async function copyInvite() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setInviteState("copied");
      setTimeout(() => setInviteState("idle"), 2000);
    } catch {
      setInviteState("blocked");
    }
  }

  async function act(id: number, action: () => Promise<unknown>) {
    setBusyId(id);
    setError(null);
    try {
      await action();
    } catch {
      setError("That didn't go through. Try again.");
    }
    // The request may already have changed elsewhere, so refresh either way.
    await refresh().catch(() => {});
    setBusyId(null);
  }

  async function openProfileOptimistic(
    userId: number,
    seed: { name?: string | null; profile_image_url?: string | null; bio?: string | null } = {}
  ) {
    const requestId = activeProfileRequestIdRef.current + 1;
    activeProfileRequestIdRef.current = requestId;

    const fallbackName = (seed.name || "Traveler").trim() || "Traveler";
    const initials =
      fallbackName
        .split(" ")
        .filter(Boolean)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase() || "TR";

    setSelectedProfile({
      user_id: userId,
      name: fallbackName,
      email: "",
      bio: seed.bio ?? "",
      verified: false,
      college: null,
      profile_image_url: seed.profile_image_url ?? null,
      trips: [],
      initials,
    });

    try {
      const profileResponse = await getUserProfile(userId);
      if (requestId !== activeProfileRequestIdRef.current) return;
      setSelectedProfile({ ...profileResponse.user, trips: profileResponse.trips });
    } catch {
      // Keep optimistic profile shown if hydration fails.
    }
  }

  const friends: Person[] = accepted.map((f) => currentUserId === f.requester_id
    ? { id: f.addressee_id, name: f.addressee_name, image: (f as any).addressee_profile_image_url }
    : { id: f.requester_id, name: f.requester_name, image: (f as any).requester_profile_image_url });

  const openPerson = (person: Person) => void openProfileOptimistic(person.id, { name: person.name, profile_image_url: person.image, bio: person.bio });

  const respondButtons = (requestId: number) => (
    <>
      <Button type="button" size="sm" variant="ghost" disabled={busyId !== null} onClick={() => void act(requestId, () => respondFriendRequest(requestId, "declined"))}>Decline</Button>
      <Button type="button" size="sm" disabled={busyId !== null} onClick={() => void act(requestId, () => respondFriendRequest(requestId, "accepted"))}>Accept</Button>
    </>
  );

  function searchAction(userId: number) {
    if (userId === currentUserId) return "You";
    if (friends.some((friend) => friend.id === userId)) return "Friends";
    if (outgoing.some((r) => r.addressee_id === userId)) return "Requested";
    const request = incoming.find((r) => r.requester_id === userId);
    if (request) return respondButtons(request.id);
    return <Button type="button" size="sm" disabled={busyId !== null} onClick={() => void act(userId, () => createFriendRequest(userId))}>Add</Button>;
  }

  return (
    <>
      <Modal
        onClose={onClose}
        title="Friends"
        footer={
          <>
            {inviteState === "blocked" && inviteLink && (
              <input readOnly value={inviteLink} aria-label="Invite link" onFocus={(event) => event.currentTarget.select()} className="app-field h-9 min-w-0 flex-1" />
            )}
            <Button type="button" variant="outline" onClick={() => void copyInvite()} disabled={!inviteLink}>
              {inviteState === "copied" ? <Check /> : <LinkIcon />}
              {inviteState === "copied" ? "Link copied" : "Copy invite link"}
            </Button>
          </>
        }
      >
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Find people by name"
          aria-label="Find people by name"
          className="app-field h-10"
        />
        {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}

        <div className="mt-4 space-y-4">
          {isSearching ? (
            searchResults === null ? (
              !error && <p className="text-sm text-muted-foreground">Searching…</p>
            ) : searchResults.length === 0 ? (
              <p className="text-sm text-muted-foreground">No one found. Send them an invite link instead.</p>
            ) : (
              <PeopleSection title="Results">
                {searchResults.map((u) => {
                  const person = { id: u.user_id, name: u.name, image: u.profile_image_url, bio: u.bio };
                  return <PersonRow key={person.id} person={person} onOpen={() => openPerson(person)}>{searchAction(person.id)}</PersonRow>;
                })}
              </PeopleSection>
            )
          ) : (
            <>
              {incoming.length > 0 && (
                <PeopleSection title="Requests">
                  {incoming.map((req) => {
                    const person = { id: req.requester_id, name: req.requester_name, image: (req as any).requester_profile_image_url };
                    return <PersonRow key={req.id} person={person} onOpen={() => openPerson(person)}>{respondButtons(req.id)}</PersonRow>;
                  })}
                </PeopleSection>
              )}
              {friends.length > 0 ? (
                <PeopleSection title={`Friends (${friends.length})`}>
                  {accepted.map((f, index) => <PersonRow key={f.id} person={friends[index]} onOpen={() => openPerson(friends[index])} />)}
                </PeopleSection>
              ) : loaded && (
                <p className="text-sm text-muted-foreground">No friends yet. Search by name or send an invite link.</p>
              )}
              {outgoing.length > 0 && (
                <PeopleSection title="Sent">
                  {outgoing.map((req) => {
                    const person = { id: req.addressee_id, name: req.addressee_name, image: (req as any).addressee_profile_image_url };
                    return <PersonRow key={req.id} person={person} onOpen={() => openPerson(person)}><span className="capitalize">{req.status}</span></PersonRow>;
                  })}
                </PeopleSection>
              )}
            </>
          )}
        </div>
      </Modal>

      {selectedProfile && (
        <UserProfileModal
          profile={selectedProfile}
          onClose={() => {
            activeProfileRequestIdRef.current += 1;
            setSelectedProfile(null);
          }}
          onSelectTrip={(tripId) => {
            onSelectTrip?.(tripId);
            onClose();
          }}
          canEditProfile={false}
        />
      )}
    </>
  );
}
