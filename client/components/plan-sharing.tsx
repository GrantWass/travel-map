"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardCopy, Share2, Trash2 } from "lucide-react";

import { createPlanShare, getPlanShare, revokePlanShare, getPlanEditors, getFriendships, updatePlanEditor, updatePlanEditorInvite, type PlanEditor } from "@/lib/api-client";
import { PLAN_EDITOR_INVITE_PATH } from "@/lib/auth-navigation";
import { useAuthStore } from "@/stores/auth-store";

export function PlanEditors({ collectionName }: { collectionName: string }) {
  const [editors, setEditors] = useState<PlanEditor[] | null>(null);
  const [friends, setFriends] = useState<PlanEditor[]>([]);
  const [friendId, setFriendId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const [{ editors }, { accepted }] = await Promise.all([
        getPlanEditors(collectionName),
        getFriendships(),
      ]);
      const userId = useAuthStore.getState().user?.user_id;
      setFriends(accepted.map((friendship) => friendship.requester_id === userId
        ? { user_id: friendship.addressee_id, name: friendship.addressee_name ?? null }
        : { user_id: friendship.requester_id, name: friendship.requester_name ?? null }));
      setEditors(editors);
    } catch {
      setError("Couldn't load plan editors. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function save(userId: number, method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const { editors } = await updatePlanEditor(collectionName, userId, method);
      setEditors(editors);
      setFriendId("");
    } catch {
      setError("Couldn't update plan editors. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const available = friends.filter((friend) => !editors?.some((editor) => editor.user_id === friend.user_id));

  return (
    <div className="mt-2 space-y-2 border-t border-border px-1 pt-2">
      {editors === null ? (
        <button type="button" disabled={busy} onClick={() => void load()} className="w-full rounded-md px-2 py-1.5 text-left text-xs font-medium hover:bg-secondary">
          {busy ? "Loading editors…" : "Manage editors"}
        </button>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">Friends you add can edit this plan from their Plans tab.</p>
          {editors.map((editor) => (
            <div key={editor.user_id} className="flex items-center justify-between gap-2 text-xs">
              <span>{editor.name || "Unnamed traveler"}</span>
              <button type="button" disabled={busy} onClick={() => void save(editor.user_id, "DELETE")} aria-label={`Remove ${editor.name || "traveler"} as editor`} className="rounded-md px-2 py-1 text-destructive hover:bg-destructive/10">
                Remove
              </button>
            </div>
          ))}
          {available.length > 0 ? (
            <div className="flex gap-1">
              <select aria-label="Friend to add" value={friendId} onChange={(event) => setFriendId(event.target.value)} className="min-w-0 flex-1 rounded-md border border-border bg-background px-1 text-xs">
                <option value="">Choose a friend</option>
                {available.map((friend) => <option key={friend.user_id} value={friend.user_id}>{friend.name || "Unnamed traveler"}</option>)}
              </select>
              <button type="button" disabled={!friendId || busy} onClick={() => void save(Number(friendId), "POST")} className="rounded-md bg-primary px-2 py-1 text-xs text-primary-foreground disabled:opacity-50">Add editor</button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{friends.length ? "All your friends already have access." : "Add a friend first to share editing access."}</p>
          )}
        </>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function PlanEditorInvite({ collectionName }: { collectionName: string }) {
  const [pending, setPending] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const ownerId = useAuthStore((state) => state.user?.user_id);
  const storageKey = `travel-map.editor-invite:${ownerId}:${collectionName}`;

  useEffect(() => {
    if (token) linkInput.current?.scrollIntoView({ block: "nearest" });
  }, [token]);

  async function updateInvite(action: "create" | "replace" | "cancel") {
    setBusy(true);
    setNotice(null);
    try {
      if (action === "cancel") {
        await updatePlanEditorInvite(collectionName, { cancel: true });
        rememberInvite(null);
        setPending(false);
        setToken(null);
        setNotice("Invite canceled.");
      } else {
        const bytes = window.crypto.getRandomValues(new Uint8Array(32));
        const inviteToken = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
        const previousToken = readInvite();
        const invite = await updatePlanEditorInvite(collectionName, {
          token: inviteToken,
          previous_token: previousToken ?? undefined,
          replace: action === "replace",
        });
        const linkToken = invite.created ? inviteToken : invite.reusable ? previousToken : null;
        rememberInvite(linkToken);
        setPending(invite.pending);
        setToken(linkToken);
      }
    } catch {
      setNotice("Couldn't update the invite. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function readInvite() {
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      return saved && /^[A-Za-z0-9_-]{43}$/.test(saved) ? saved : null;
    } catch {
      return null;
    }
  }

  function rememberInvite(value: string | null) {
    try {
      if (value) window.sessionStorage.setItem(storageKey, value);
      else window.sessionStorage.removeItem(storageKey);
    } catch {
      // The invite remains available in this menu when browser storage is unavailable.
    }
  }

  const inviteUrl = token ? `${window.location.origin}${PLAN_EDITOR_INVITE_PATH}#${token}` : "";
  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setNotice("Invite link copied.");
    } catch {
      setNotice("Select the invite link above to copy it.");
    }
  }

  return (
    <div className="mt-2 space-y-2 border-t border-border px-1 pt-2">
      <p className="px-1 text-sm font-semibold">Invite to edit</p>
      <p className="px-1 text-xs text-muted-foreground">
        Send this link to one person. After signing in and joining, they can edit the plan from their Plans tab.
        The link expires after seven days.
      </p>
      {token ? (
        <>
          <input
            ref={linkInput}
            aria-label="Editor invite link"
            className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs"
            readOnly
            value={inviteUrl}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button type="button" onClick={() => void copyInvite()} className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-secondary">
            Copy invite link
          </button>
        </>
      ) : pending ? (
        <>
          <p className="text-xs text-muted-foreground">
            A pending invite was created elsewhere. Replacing it disables the previous link.
          </p>
          <button type="button" disabled={busy} onClick={() => void updateInvite("replace")} className="rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
            Replace invite link
          </button>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={() => void updateInvite("create")} className="rounded-md bg-primary px-2 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50">
          Invite via link
        </button>
      )}
      {pending && (
        <button type="button" disabled={busy} onClick={() => void updateInvite("cancel")} className="ml-1 rounded-md px-2 py-1 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-50">
          Cancel invite
        </button>
      )}
      {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
    </div>
  );
}

interface ShareMenuProps {
  collectionName: string | null;
  variant?: "full" | "icon";
  onError: (message: string) => void;
}

/** Copy the plan's share link, or stop sharing it entirely. */
export function ShareMenu({ collectionName, variant = "full", onError }: ShareMenuProps) {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const shareUrl = token ? `${window.location.origin}/shared-plan/${token}` : "";

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setStatus(null);
    setBusy(true);
    try {
      const { share_token } = await getPlanShare(collectionName);
      setToken(share_token);
    } catch {
      setToken(null);
      onError("Couldn't load the share link for this plan.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    setStatus(null);
    setBusy(true);
    try {
      const shareToken = token ?? (await createPlanShare(collectionName)).share_token;
      setToken(shareToken);
      try {
        await navigator.clipboard.writeText(`${window.location.origin}/shared-plan/${shareToken}`);
        setStatus("Link copied");
      } catch {
        setStatus("Select the link above to copy it.");
      }
    } catch {
      onError("Couldn't create a share link. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function stopSharing() {
    setBusy(true);
    try {
      await revokePlanShare(collectionName);
      setToken(null);
      setStatus("Sharing turned off");
    } catch {
      onError("Couldn't turn off sharing. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => void toggle()}
        className={variant === "icon"
          ? "flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition-all duration-200 hover:bg-secondary hover:shadow-xs hover:text-foreground"
          : "flex h-9 items-center gap-1.5 rounded-full bg-secondary/60 px-3 text-xs font-medium text-foreground transition-all duration-200 hover:bg-secondary hover:shadow-sm"}
        aria-label={collectionName ? `Share "${collectionName}"` : "Share all plans"}
        aria-expanded={open}
        title={collectionName ? `Share "${collectionName}"` : "Share all plans"}
      >
        <Share2 className={variant === "icon" ? "h-3 w-3" : "h-4 w-4"} />
        {variant === "full" && "Share"}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-20 max-h-[60dvh] w-60 overflow-y-auto rounded-xl border border-border bg-card p-2 shadow-lg">
          <p className="px-1 pb-1 text-sm font-semibold">Share view-only</p>
          <p className="px-1 pb-2 text-xs text-muted-foreground">
            Anyone with the link can view {collectionName ? "this plan" : "your plans"} without signing in.
          </p>
          {token && (
            <input
              aria-label="View-only share link"
              className="mb-1 w-full rounded-md border border-border bg-background px-2 py-1 text-xs"
              readOnly
              value={shareUrl}
              onFocus={(event) => event.currentTarget.select()}
            />
          )}
          <button
            type="button"
            onClick={() => void copyLink()}
            disabled={busy}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-foreground hover:bg-secondary disabled:opacity-50"
          >
            <ClipboardCopy className="h-3.5 w-3.5" />
            {busy ? "Working…" : token ? "Copy view-only link" : "Create view-only link"}
          </button>
          {token && (
            <button
              type="button"
              onClick={() => void stopSharing()}
              disabled={busy}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-destructive hover:bg-destructive/10 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Stop sharing
            </button>
          )}
          {status && <p role="status" className="px-2 pt-1 text-[11px] text-muted-foreground">{status}</p>}
          {collectionName && (
            <>
              <PlanEditorInvite collectionName={collectionName} />
              <PlanEditors collectionName={collectionName} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
