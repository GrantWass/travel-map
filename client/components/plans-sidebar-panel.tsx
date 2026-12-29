"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  Check,
  LogOut,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  FolderOpen,
  ImagePlus,
  MapPin,
  Notebook,
  Pencil,
  Plane,
  Plus,
  Share2,
  Trash2,
  X,
} from "lucide-react";

import { ScrollArea } from "@/components/ui/scroll-area";
import ConfirmDialog from "@/components/confirm-dialog";
import PlanItinerary, { type PlanItinerarySource } from "@/components/plan-itinerary";
import PlacePicker from "@/components/place-picker";
import StopItemCard, {
  ACTIVITY_CARD_CONFIG,
  LODGING_CARD_CONFIG,
  StopSection,
} from "@/components/stop-item-card";
import { JourneyCard, JourneyForm, type PlanPlace } from "@/components/journey-form";
import { INPUT_CLASS, TEXTAREA_CLASS } from "@/lib/ui-constants";
import { createPlanShare, getPlanShare, revokePlanShare, getPlanEditors, getFriendships, updatePlanEditor, updatePlanEditorInvite, uploadImage, type PlanEditor, type SharedPlanCollection, type CustomPlanItem, type PlanCollectionDetail, type PlanJourney, type PlanJourneyPayload } from "@/lib/api-client";
import { PLAN_EDITOR_INVITE_PATH } from "@/lib/auth-navigation";
import { looksLikeLink, unfurlLink } from "@/lib/link-unfurl";
import { formatShortDate, journeyCopyLine, journeyDurationMinutes, journeyModeMeta, journeySummary, journeyTitle, normalizeClockTime, sortJourneys } from "@/lib/journeys";
import type { PlaceOption } from "@/lib/client-types";
import type { SavedActivityEntry, SavedLodgingEntry } from "@/lib/client-types";
import { useAuthStore } from "@/stores/auth-store";
import { ALL_PLANS_COLLECTION_SCOPE } from "@/stores/trip-map-store";

function mapPoint(latitude: unknown, longitude: unknown): [number, number][] {
  return typeof latitude === "number" && typeof longitude === "number" ? [[latitude, longitude]] : [];
}

function normalizeLink(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function formatPlanDateRange(start: string | null | undefined, end: string | null | undefined): string | null {
  const from = start ? formatShortDate(start) : null;
  const to = end ? formatShortDate(end) : null;
  if (from && to) return `${from} – ${to}`;
  return from ?? to;
}

export interface CustomItemPayload {
  title: string;
  notes?: string;
  address?: string;
  cost?: string;
  link_url?: string;
  collection_name?: string | null;
  item_type?: "activity" | "lodging";
  description?: string;
  latitude?: number | null;
  longitude?: number | null;
  thumbnail_url?: string | null;
}

interface PlansSidebarPanelProps {
  error?: string | null;
  savedActivities: SavedActivityEntry[];
  savedLodgings: SavedLodgingEntry[];
  customItems: CustomPlanItem[];
  journeys: PlanJourney[];
  collections: string[];
  collectionDetails?: PlanCollectionDetail[];
  sharedPlan?: SharedPlanCollection;
  sharedCollections: SharedPlanCollection[];
  onOpenSharedPlan: (plan: SharedPlanCollection) => void;
  onCloseSharedPlan: () => void;
  onLeaveSharedPlan: (plan: SharedPlanCollection) => void;
  onClose: () => void;
  onOpenTrip: (tripId: number) => void;
  onToggleSavedActivity: (activityId: number) => void;
  onToggleSavedLodging: (lodgingId: number) => void;
  onCreateCollection: (name: string) => void;
  onDeleteCollection: (name: string) => void;
  onMoveActivity: (activityId: number, collectionName: string | null) => void;
  onMoveLodging: (lodgingId: number, collectionName: string | null) => void;
  onAddCustomItem: (payload: CustomItemPayload) => void;
  onUpdateCustomItem: (itemId: number, patch: CustomItemPayload) => void;
  onDeleteCustomItem: (itemId: number) => void;
  onMoveCustomItem: (itemId: number, collectionName: string | null) => void;
  onAddJourney: (payload: PlanJourneyPayload) => void;
  onUpdateJourney: (journeyId: number, patch: PlanJourneyPayload) => void;
  onDeleteJourney: (journeyId: number) => void;
  onUpdateCollectionDates: (name: string, startDate: string | null, endDate: string | null) => void;
  onShowMap: () => void;
  onSelectCollection: (name: string | null) => void;
  /** The expanded item, shared with the map so a pin can open its card. */
  openItemKey: string | null;
  /** Expand an item (or none) and center the map on its places; no places means the whole plan. */
  onOpenItem: (key: string | null, points: [number, number][]) => void;
  /** On phones the map covers this list. */
  mapCoversList: boolean;
}

type StopType = "activity" | "lodging";
type AddKind = StopType | "travel";

interface MoveMenuProps {
  collections: string[];
  currentCollection: string | null;
  onMove: (collectionName: string | null) => void;
}

function MoveMenu({ collections, currentCollection, onMove }: MoveMenuProps) {
  const [showMenu, setShowMenu] = useState(false);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setShowMenu((v) => !v)}
        className="flex h-7 w-7 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-all duration-200 hover:bg-secondary hover:shadow-xs"
        title="Move to plan"
        aria-expanded={showMenu}
      >
        <FolderOpen className="h-3.5 w-3.5" />
      </button>
      {showMenu && (
        <div className="absolute right-0 top-8 z-10 w-44 max-w-[calc(100vw-3rem)] rounded-lg border border-border bg-card p-1 shadow-lg">
          <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">Move to plan</p>
          {[null, ...collections].map((name) => {
            const isCurrent = name === currentCollection;
            return (
              <button
                key={name ?? ""}
                type="button"
                aria-current={isCurrent ? "true" : undefined}
                onClick={() => { onMove(name); setShowMenu(false); }}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-secondary ${isCurrent ? "bg-primary/10 font-semibold text-foreground" : "text-muted-foreground"}`}
              >
                <span className="min-w-0 truncate">{name ?? "No plan"}</span>
                {isCurrent && <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PlanEditors({ collectionName }: { collectionName: string }) {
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

function PlanEditorInvite({ collectionName }: { collectionName: string }) {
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
function ShareMenu({ collectionName, variant = "full", onError }: ShareMenuProps) {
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

interface StopFormProps {
  defaultType: StopType;
  initial?: CustomPlanItem | null;
  targetCollectionLabel: string | null;
  onSubmit: (payload: CustomItemPayload) => void;
  onCancel: () => void;
}

/** Add/edit form mirroring trip stop properties (title, place, cost, link, notes). */
function StopForm({ defaultType, initial, targetCollectionLabel, onSubmit, onCancel }: StopFormProps) {
  const [itemType, setItemType] = useState<StopType>((initial?.item_type as StopType) ?? defaultType);
  const [title, setTitle] = useState(initial?.title || "");
  const [place, setPlace] = useState<PlaceOption | null>(
    initial?.latitude != null && initial?.longitude != null && initial?.address
      ? { label: initial.address, address: initial.address, latitude: initial.latitude, longitude: initial.longitude }
      : null,
  );
  const [cost, setCost] = useState(initial?.cost || "");
  const [linkUrl, setLinkUrl] = useState(initial?.link_url || "");
  const [notes, setNotes] = useState(initial?.description || initial?.notes || "");
  const [thumbnailUrl, setThumbnailUrl] = useState(initial?.thumbnail_url || "");
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");

  async function handleImageUpload(file?: File) {
    if (!file) {
      setThumbnailUrl("");
      setImageError("");
      return;
    }
    setIsUploadingImage(true);
    setImageError("");
    try {
      const url = await uploadImage(file, itemType === "lodging" ? "plans/lodging" : "plans/activity");
      setThumbnailUrl(url);
    } catch {
      setImageError("Could not upload this image. Please try again.");
    } finally {
      setIsUploadingImage(false);
    }
  }

  async function handleLinkChange(value: string) {
    setLinkUrl(value);
    const trimmed = value.trim();
    if (!looksLikeLink(trimmed)) return;

    const preview = await unfurlLink(trimmed);
    if (!preview) return;
    if (!title.trim()) setTitle(preview.title ?? "");
    if (!notes.trim()) setNotes(preview.description ?? "");
  }

  function submit() {
    if (!title.trim()) return;
    onSubmit({
      title: title.trim(),
      address: place?.address ?? undefined,
      cost: cost.trim() || undefined,
      notes: notes.trim() || undefined,
      link_url: normalizeLink(linkUrl),
      item_type: itemType,
      description: notes.trim() || undefined,
      latitude: place?.latitude ?? null,
      longitude: place?.longitude ?? null,
      thumbnail_url: thumbnailUrl || null,
    });
  }

  return (
    <div className="flex flex-col gap-2">
      {/* When adding, the button that opened this form already chose the type. */}
      {initial && <div className="grid grid-cols-2 gap-1 rounded-lg bg-secondary p-1">
        {(["activity", "lodging"] as StopType[]).map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => setItemType(type)}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all duration-200 ${
              itemType === type ? "bg-background text-foreground shadow-sm ring-1 ring-black/5" : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
            }`}
          >
            {type === "activity" ? <MapPin className="h-3.5 w-3.5" /> : <BedDouble className="h-3.5 w-3.5" />}
            {type === "activity" ? "Activity" : "Stay"}
          </button>
        ))}
      </div>}
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
          if (e.key === "Escape") onCancel();
        }}
        placeholder={itemType === "activity" ? "What do you want to do?" : "Where do you want to stay?"}
        className={`${INPUT_CLASS} w-full`}
      />
      <PlacePicker
        label=""
        placeholder="Search for a place"
        value={place}
        onChange={setPlace}
        mode="address"
      />
      <div className="flex gap-2">
        <input
          value={linkUrl}
          onChange={(e) => void handleLinkChange(e.target.value)}
          placeholder="Paste a link — we'll fill in details"
          type="url"
          className={`${INPUT_CLASS} min-w-0 flex-1 border-dashed`}
        />
        <input
          value={cost}
          onChange={(e) => setCost(e.target.value)}
          placeholder="Cost / person"
          className={`${INPUT_CLASS} w-32 flex-shrink-0`}
        />
      </div>
      <div className="flex items-center gap-2">
        <label className="inline-flex flex-shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-border bg-background px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
          <ImagePlus className="h-3.5 w-3.5" />
          {thumbnailUrl ? "Change photo" : "Photo"}
          <input
            type="file"
            accept="image/*"
            disabled={isUploadingImage}
            className="sr-only"
            onChange={(e) => void handleImageUpload(e.target.files?.[0])}
          />
        </label>
        {isUploadingImage ? (
          <p className="text-xs text-muted-foreground">Uploading...</p>
        ) : imageError ? (
          <p className="text-xs text-destructive">{imageError}</p>
        ) : thumbnailUrl ? (
          <Image
            src={thumbnailUrl}
            alt=""
            width={32}
            height={32}
            sizes="32px"
            className="h-8 w-8 rounded-md border border-border object-cover"
          />
        ) : null}
      </div>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        rows={2}
        placeholder="Notes (optional)"
        className={`${TEXTAREA_CLASS} w-full`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {targetCollectionLabel ? (
          <p className="text-xs text-muted-foreground">Saving to “{targetCollectionLabel}”</p>
        ) : (
          <p className="text-xs text-muted-foreground">Not in a plan yet</p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1 text-xs font-medium text-muted-foreground hover:bg-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!title.trim()}
            className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
          >
            {initial ? "Save" : "Add"}
          </button>
        </div>
      </div>
    </div>
  );
}

interface CustomStopCardProps {
  item: CustomPlanItem;
  collections: string[];
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onSave: (patch: CustomItemPayload) => void;
  onDelete: () => void;
  onMove?: (collectionName: string | null) => void;
}

/** Trip-style card for a user-authored plan item, expandable with edit/move/delete actions. */
function CustomStopCard({ item, collections, isExpanded, onToggleExpanded, onSave, onDelete, onMove }: CustomStopCardProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (isEditing) {
    return (
      <div className="rounded-2xl border border-primary/30 bg-secondary/40 p-3">
        <StopForm
          defaultType={(item.item_type as StopType) ?? "activity"}
          initial={item}
          targetCollectionLabel={item.collection_name}
          onSubmit={(payload) => {
            onSave({ ...payload, collection_name: item.collection_name });
            setIsEditing(false);
          }}
          onCancel={() => setIsEditing(false)}
        />
      </div>
    );
  }

  const config = item.item_type === "lodging" ? LODGING_CARD_CONFIG : ACTIVITY_CARD_CONFIG;

  return (
    <>
    <StopItemCard
      id={`plan-item-custom-${item.custom_item_id}`}
      item={{
        title: item.title,
        description: item.description || item.notes,
        address: item.address,
        link_url: item.link_url,
        cost: item.cost,
      }}
      thumbnailUrl={item.thumbnail_url ?? null}
      isExpanded={isExpanded}
      onSelect={onToggleExpanded}
      config={config}
      actions={
        <>
          <button
            type="button"
            onClick={() => setIsEditing(true)}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Pencil className="h-3 w-3" />
            Edit
          </button>
          <div className="ml-auto flex items-center gap-1">
            {onMove && <MoveMenu collections={collections} currentCollection={item.collection_name} onMove={onMove} />}
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
              aria-label="Delete plan item"
              title="Delete"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      }
    />
    <ConfirmDialog
      open={confirmDelete}
      title="Delete this item?"
      description={`"${item.title}" will be removed from your plans.`}
      onConfirm={() => { onDelete(); setConfirmDelete(false); }}
      onCancel={() => setConfirmDelete(false)}
    />
    </>
  );
}

interface SavedStopActionsProps {
  entry: { tripTitle: string };
  collections: string[];
  currentCollection: string | null;
  onOpenTrip: () => void;
  onRemove: () => void;
  onMove?: (collectionName: string | null) => void;
}

function SavedStopActions({ entry, collections, currentCollection, onOpenTrip, onRemove, onMove }: SavedStopActionsProps) {
  return (
    <>
      <span className="min-w-0 truncate text-xs text-muted-foreground">From “{entry.tripTitle}”</span>
      <div className="ml-auto flex flex-shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onOpenTrip}
          className="inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          View trip
          <ArrowRight className="h-3 w-3" />
        </button>
        {onMove && <MoveMenu collections={collections} currentCollection={currentCollection} onMove={onMove} />}
        <button
          type="button"
          onClick={onRemove}
          className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          aria-label="Remove from plans"
          title="Remove from plans"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </>
  );
}

export default function PlansSidebarPanel({
  error,
  savedActivities,
  savedLodgings,
  customItems,
  journeys,
  collections,
  collectionDetails,
  sharedPlan,
  sharedCollections,
  onOpenSharedPlan,
  onCloseSharedPlan,
  onLeaveSharedPlan,
  onClose,
  onOpenTrip,
  onToggleSavedActivity,
  onToggleSavedLodging,
  onCreateCollection,
  onDeleteCollection,
  onMoveActivity,
  onMoveLodging,
  onAddCustomItem,
  onUpdateCustomItem,
  onDeleteCustomItem,
  onMoveCustomItem,
  onAddJourney,
  onUpdateJourney,
  onDeleteJourney,
  onUpdateCollectionDates,
  onShowMap,
  onSelectCollection,
  openItemKey,
  onOpenItem,
  mapCoversList,
}: PlansSidebarPanelProps) {
  const [newCollectionName, setNewCollectionName] = useState("");
  const [showNewCollectionInput, setShowNewCollectionInput] = useState(false);
  const [copiedItinerary, setCopiedItinerary] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // The one open add form: which plan it targets (null = Unsorted) and what kind of item.
  const [adding, setAdding] = useState<{ target: string | null; kind: AddKind } | null>(null);
  const [openCollection, setOpenCollection] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [dateEditorFor, setDateEditorFor] = useState<string | null>(null);
  const [draftStartDate, setDraftStartDate] = useState("");
  const [draftEndDate, setDraftEndDate] = useState("");
  const [collapsedCollectionKeys, setCollapsedCollectionKeys] = useState<Set<string>>(() => new Set());
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDeleteCollectionName, setConfirmDeleteCollectionName] = useState<string | null>(null);

  const totalCount = savedActivities.length + savedLodgings.length + customItems.length + journeys.length;

  function flash(message: string) {
    setStatus(message);
    window.setTimeout(() => setStatus(null), 2500);
  }

  function startAdding(target: string | null, kind: AddKind) {
    setShowNewCollectionInput(false);
    setAdding((current) => (current?.target === target && current.kind === kind ? null : { target, kind }));
  }

  function openPlan(name: string | null) {
    setAdding(null);
    setDateEditorFor(null);
    setOpenCollection(name);
    onSelectCollection(name ?? ALL_PLANS_COLLECTION_SCOPE);
  }

  function savePlanDates(name: string) {
    if (draftStartDate && draftEndDate && draftEndDate < draftStartDate) {
      setActionError("The end date can't be before the start date.");
      return;
    }
    setActionError(null);
    onUpdateCollectionDates(name, draftStartDate || null, draftEndDate || null);
    setDateEditorFor(null);
  }

  function handleCreateCollection() {
    const name = newCollectionName.trim();
    if (!name) return;
    onCreateCollection(name);
    setNewCollectionName("");
    setShowNewCollectionInput(false);
    openPlan(name);
    flash(`Created “${name}”. Add your first item below.`);
  }

  const allCollectionNames = [
    ...new Set([
      ...collections,
      ...savedActivities.map((a) => a.collectionName),
      ...savedLodgings.map((l) => l.collectionName),
      ...customItems.map((item) => item.collection_name),
      ...journeys.map((journey) => journey.collection_name),
    ].filter(Boolean) as string[]),
  ].sort();

  /** Everything filed under one plan (null = Unsorted). */
  function itemsIn(collection: string | null) {
    const matches = (value: string | null | undefined) => (value || null) === collection;
    const custom = customItems.filter((c) => matches(c.collection_name));
    const items = {
      activities: savedActivities.filter((a) => matches(a.collectionName)),
      lodgings: savedLodgings.filter((l) => matches(l.collectionName)),
      customActivities: custom.filter((c) => c.item_type !== "lodging"),
      customLodgings: custom.filter((c) => c.item_type === "lodging"),
      journeys: sortJourneys(journeys.filter((j) => matches(j.collection_name))),
    };
    const count = items.activities.length + items.lodgings.length + custom.length + items.journeys.length;
    return { ...items, custom, count };
  }

  const hasUnsorted = itemsIn(null).count > 0;

  /** Mapped places in a plan, offered as one-tap From/To choices when adding travel. */
  function planPlacesFor(collection: string | null): PlanPlace[] {
    const { activities, lodgings, custom } = itemsIn(collection);
    const toPlace = (kind: PlanPlace["kind"], key: string, label: string, address: string | null | undefined, lat: unknown, lng: unknown): PlanPlace[] =>
      typeof lat === "number" && typeof lng === "number" ? [{ kind, key, label, address: address ?? null, latitude: lat, longitude: lng }] : [];
    return [
      ...lodgings.flatMap(({ lodging: l }) => toPlace("stay", `lodging-${l.lodge_id}`, l.title || "Untitled stay", l.address, l.latitude, l.longitude)),
      ...custom.flatMap((c) => toPlace(c.item_type === "lodging" ? "stay" : "activity", `custom-${c.custom_item_id}`, c.title || "Untitled place", c.address, c.latitude, c.longitude)),
      ...activities.flatMap(({ activity: a }) => toPlace("activity", `activity-${a.activity_id}`, a.title || "Untitled activity", a.address, a.latitude, a.longitude)),
    ];
  }

  async function handleCopyItinerary() {
    if (totalCount === 0) return;
    const sections: string[] = ["My Travel Plans", ""];

    for (const col of [...allCollectionNames, ...(hasUnsorted ? [null] : [])]) {
      const items = itemsIn(col);
      if (items.count === 0) continue;
      sections.push(col ?? "Unsorted");
      for (const journey of items.journeys) sections.push(journeyCopyLine(journey));
      for (const { activity } of items.activities) sections.push(`- Do: ${activity.title || "Untitled activity"}${activity.address ? ` (${activity.address})` : ""}`);
      for (const { lodging } of items.lodgings) sections.push(`- Stay: ${lodging.title || "Untitled stay"}${lodging.address ? ` (${lodging.address})` : ""}`);
      for (const item of items.custom) sections.push(`- ${item.item_type === "lodging" ? "Stay" : "Do"}: ${item.title}${item.address ? ` (${item.address})` : ""}`);
      sections.push("");
    }

    try {
      await navigator.clipboard.writeText(sections.join("\n"));
      setCopiedItinerary(true);
      window.setTimeout(() => setCopiedItinerary(false), 2000);
    } catch {
      setActionError("Couldn't copy your plans — the browser blocked clipboard access.");
    }
  }

  /** Opening an item centers the map on it; closing it goes back to the whole plan. */
  function toggleExpanded(itemKey: string, points: [number, number][]) {
    const closing = openItemKey === itemKey;
    onOpenItem(closing ? null : itemKey, closing ? [] : points);
  }

  function savedRow(entry: SavedActivityEntry | SavedLodgingEntry) {
    const isActivity = "activity" in entry;
    const item = isActivity ? entry.activity : entry.lodging;
    const id = isActivity ? entry.activity.activity_id : entry.lodging.lodge_id;
    const itemKey = `${isActivity ? "activity" : "stay"}-${id}`;
    return (
      <StopItemCard
        key={itemKey}
        id={`plan-item-${itemKey}`}
        item={item}
        thumbnailUrl={item.thumbnail_url || entry.tripThumbnail}
        isExpanded={openItemKey === itemKey}
        onSelect={() => toggleExpanded(itemKey, mapPoint(item.latitude, item.longitude))}
        config={isActivity ? ACTIVITY_CARD_CONFIG : LODGING_CARD_CONFIG}
        actions={
          <SavedStopActions
            entry={entry}
            collections={allCollectionNames}
            currentCollection={entry.collectionName}
            onOpenTrip={() => onOpenTrip(entry.tripId)}
            onRemove={() => (isActivity ? onToggleSavedActivity(id) : onToggleSavedLodging(id))}
            onMove={sharedPlan ? undefined : (col) => (isActivity ? onMoveActivity(id, col) : onMoveLodging(id, col))}
          />
        }
      />
    );
  }

  function customRow(item: CustomPlanItem) {
    const itemKey = `custom-${item.custom_item_id}`;
    return (
      <CustomStopCard
        key={itemKey}
        item={item}
        collections={allCollectionNames}
        isExpanded={openItemKey === itemKey}
        onToggleExpanded={() => toggleExpanded(itemKey, mapPoint(item.latitude, item.longitude))}
        onSave={(patch) => onUpdateCustomItem(item.custom_item_id, patch)}
        onDelete={() => onDeleteCustomItem(item.custom_item_id)}
        onMove={sharedPlan ? undefined : (col) => onMoveCustomItem(item.custom_item_id, col)}
      />
    );
  }

  function journeyRow(journey: PlanJourney, planPlaces: PlanPlace[]) {
    const itemKey = `journey-${journey.journey_id}`;
    return (
      <JourneyCard
        key={itemKey}
        journey={journey}
        planPlaces={planPlaces}
        isExpanded={openItemKey === itemKey}
        onToggleExpanded={() => toggleExpanded(itemKey, [
          ...mapPoint(journey.origin_latitude, journey.origin_longitude),
          ...mapPoint(journey.destination_latitude, journey.destination_longitude),
        ])}
        onSave={(patch) => onUpdateJourney(journey.journey_id, patch)}
        onDelete={() => onDeleteJourney(journey.journey_id)}
        moveMenu={!sharedPlan && <MoveMenu collections={allCollectionNames} currentCollection={journey.collection_name} onMove={(col) => onUpdateJourney(journey.journey_id, { collection_name: col })} />}
      />
    );
  }

  // A pin on the map can open a card that is scrolled away or inside a collapsed plan.
  const openItemCollection = [
    ...customItems.map((item) => ({ key: `custom-${item.custom_item_id}`, collection: item.collection_name })),
    ...savedActivities.map((entry) => ({ key: `activity-${entry.activity.activity_id}`, collection: entry.collectionName })),
    ...savedLodgings.map((entry) => ({ key: `stay-${entry.lodging.lodge_id}`, collection: entry.collectionName })),
    ...journeys.map((journey) => ({ key: `journey-${journey.journey_id}`, collection: journey.collection_name })),
  ].filter(({ key }) => key === openItemKey).map(({ collection }) => collection ?? "")[0];
  useEffect(() => {
    if (!openItemKey || openItemCollection === undefined || mapCoversList) return;
    setCollapsedCollectionKeys((current) => {
      if (!current.has(openItemCollection)) return current;
      const next = new Set(current);
      next.delete(openItemCollection);
      return next;
    });
    // Let the card expand first, so all of it is brought into view.
    const timer = window.setTimeout(() => document.getElementById(`plan-item-${openItemKey}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
    return () => window.clearTimeout(timer);
  }, [openItemKey, openItemCollection, mapCoversList]);

  /** Travel (in date order), stays and activities for one plan. Empty sections are hidden. */
  function renderSections(name: string | null) {
    const items = itemsIn(name);
    const places = planPlacesFor(name);
    return (
      <>
        <StopSection title={<><Plane className="h-3.5 w-3.5 text-sky-500" /> <span className="text-sky-700">Travel</span></>}>
          {items.journeys.map((journey) => journeyRow(journey, places))}
        </StopSection>
        <StopSection title={<><BedDouble className="h-3.5 w-3.5 text-emerald-500" /> <span className="text-emerald-700">Stays</span></>}>
          {[...items.lodgings.map(savedRow), ...items.customLodgings.map(customRow)]}
        </StopSection>
        <StopSection title={<><MapPin className="h-3.5 w-3.5 text-violet-500" /> <span className="text-violet-700">Activities</span></>}>
          {[...items.activities.map(savedRow), ...items.customActivities.map(customRow)]}
        </StopSection>
      </>
    );
  }

  /** One-tap add bar shared by the overview (adds to Unsorted) and a plan's detail view. */
  function renderAddBar(target: string | null) {
    const kinds: { kind: AddKind; label: string; icon: typeof MapPin }[] = [
      { kind: "activity", label: "Activity", icon: MapPin },
      { kind: "lodging", label: "Stay", icon: BedDouble },
      { kind: "travel", label: "Travel", icon: Plane },
    ];
    return (
      <div className="grid grid-cols-3 gap-1.5 border-b border-border px-4 py-3">
        {kinds.map(({ kind, label, icon: Icon }) => {
          const active = adding?.target === target && adding.kind === kind;
          return (
            <button
              key={kind}
              type="button"
              onClick={() => startAdding(target, kind)}
              aria-label={`Add ${label.toLowerCase()}`}
              aria-pressed={active}
              className={`flex h-14 flex-col items-center justify-center gap-1 rounded-xl border text-[11px] font-semibold transition-colors ${
                active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-secondary"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          );
        })}
      </div>
    );
  }

  function renderAddForm(target: string | null) {
    if (!adding || adding.target !== target) return null;
    const where = target ?? "Unsorted";
    const done = (message: string) => {
      setAdding(null);
      flash(message);
    };
    let form: ReactNode;
    if (adding.kind === "travel") {
      form = (
        <JourneyForm
          planPlaces={planPlacesFor(target)}
          targetCollectionLabel={target}
          onSubmit={(payload) => { onAddJourney({ ...payload, collection_name: target }); done(`Added ${journeyModeMeta(payload.mode ?? "flight").label.toLowerCase()} to ${where}.`); }}
          onCancel={() => setAdding(null)}
        />
      );
    } else {
      form = (
        <StopForm
          key={`${where}-${adding.kind}`}
          defaultType={adding.kind}
          targetCollectionLabel={target}
          onSubmit={(payload) => { onAddCustomItem({ ...payload, collection_name: target }); done(`Added ${payload.title} to ${where}.`); }}
          onCancel={() => setAdding(null)}
        />
      );
    }
    return <div className="border-b border-border bg-card px-4 py-3">{form}</div>;
  }

  function renderBanners() {
    return (
      <>
        {status && <div role="status" className="border-b border-success/20 bg-success/10 px-4 py-2 text-xs font-medium text-foreground">{status}</div>}
        {error && <div className="border-b border-destructive/20 bg-destructive/10 px-5 py-2 text-xs text-destructive">{error}</div>}
        {actionError && (
          <div role="alert" className="flex items-center gap-2 border-b border-destructive/20 bg-destructive/10 px-5 py-2 text-xs text-destructive">
            <span className="min-w-0 flex-1">{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss error" className="flex-shrink-0 rounded-full p-0.5 hover:bg-destructive/10">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </>
    );
  }

  /** Trip-like detail view for one plan. */
  function renderCollectionDetail(name: string) {
    const detail = collectionDetails?.find((entry) => entry.name === name);
    const items = itemsIn(name);
    const dateRange = formatPlanDateRange(detail?.start_date, detail?.end_date);
    const itinerarySources: PlanItinerarySource[] = [
      ...items.activities.map((entry) => ({ sourceType: "activity" as const, sourceId: entry.activity.activity_id, title: entry.activity.title || "Untitled activity", detail: entry.activity.address, details: { stop: entry.activity }, scheduleType: "time" as const })),
      ...items.lodgings.map((entry) => ({ sourceType: "lodging" as const, sourceId: entry.lodging.lodge_id, title: entry.lodging.title || "Untitled stay", detail: entry.lodging.address, details: { stop: entry.lodging }, scheduleType: "night" as const })),
      ...items.custom.map((item) => ({ sourceType: "custom" as const, sourceId: item.custom_item_id, title: item.title || "Untitled item", detail: item.address, details: { stop: { title: item.title, address: item.address, link_url: item.link_url, description: item.description || item.notes } }, scheduleType: item.item_type === "lodging" ? "night" as const : "time" as const })),
      ...items.journeys.map((journey) => ({ sourceType: "journey" as const, sourceId: journey.journey_id, title: journeyTitle(journey), detail: journeySummary(journey), details: { journey }, scheduleType: "time" as const, defaultTime: normalizeClockTime(journey.depart_time), defaultDurationMinutes: journeyDurationMinutes(journey), journeyMode: journey.mode, defaultDate: journey.depart_date ?? undefined, returnDate: journey.return_date ?? undefined })),
    ];

    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-14 flex-shrink-0 items-center justify-between gap-2 py-2 border-b border-border/40 px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => sharedPlan ? onCloseSharedPlan() : openPlan(null)}
              className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground transition-all duration-200 hover:bg-secondary hover:shadow-sm hover:text-foreground"
              aria-label="Back to all plans"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 flex-col">
              <div className="flex min-w-0 items-center gap-1.5">
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <h2 className="truncate text-sm font-semibold tracking-tight text-foreground">{name}</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDraftStartDate(detail?.start_date ?? "");
                  setDraftEndDate(detail?.end_date ?? "");
                  setDateEditorFor(dateEditorFor === name ? null : name);
                }}
                className="w-fit text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                aria-label={dateRange ? `Trip dates ${dateRange}. Edit dates` : "Set trip dates for this plan"}
              >
                {dateRange ?? "+ Add dates"}
              </button>
            </div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1">
            <PlanItinerary key={name} collectionName={name} sharedCollectionId={sharedPlan?.collection_id} sources={itinerarySources} defaultStartDate={detail?.start_date} defaultEndDate={detail?.end_date} />
            {sharedPlan ? (
              <button
                type="button"
                onClick={() => setConfirmLeave(true)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                aria-label={`Leave plan "${name}"`}
                title="Leave plan"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : (
              <>
                <ShareMenu key={name} collectionName={name} onError={setActionError} />
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCollectionName(name)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                  aria-label={`Delete plan "${name}"`}
                  title="Delete plan"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>

        {dateEditorFor === name && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border/40 bg-secondary/20 px-4 py-2">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="plan-start-date">Start</label>
            <input id="plan-start-date" type="date" value={draftStartDate} onChange={(e) => setDraftStartDate(e.target.value)} className={`${INPUT_CLASS} h-8 w-auto`} />
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="plan-end-date">End</label>
            <input id="plan-end-date" type="date" value={draftEndDate} min={draftStartDate || undefined} onChange={(e) => setDraftEndDate(e.target.value)} className={`${INPUT_CLASS} h-8 w-auto`} />
            <div className="ml-auto flex items-center gap-2">
              <button type="button" onClick={() => setDateEditorFor(null)} className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary">Cancel</button>
              <button type="button" onClick={() => savePlanDates(name)} className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground">Save</button>
            </div>
          </div>
        )}

        {renderAddBar(name)}
        {renderBanners()}

        <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-hidden bg-secondary" viewportClassName="[&>div]:!block [&>div]:!w-full [&>div]:!min-w-0 [&>div]:max-w-full">
          {renderAddForm(name)}
          <div className="flex w-full min-w-0 max-w-full flex-col gap-5 p-4">
            {items.count === 0 && !adding ? (
              <div className="rounded-2xl border border-dashed border-primary/20 bg-primary/5 p-4">
                <p className="text-sm font-semibold text-foreground">This plan is empty</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  Add how you&rsquo;re getting there, where you&rsquo;re staying and things to do above — or save places from any trip on the map. Then open the itinerary to lay it out day by day.
                </p>
              </div>
            ) : (
              renderSections(name)
            )}
          </div>
        </ScrollArea>
      </div>
    );
  }

  /** Collapsible summary of one plan in the overview list. */
  function renderCollectionSection(name: string | null) {
    const { count } = itemsIn(name);
    const collectionKey = name ?? "";
    const collapsed = collapsedCollectionKeys.has(collectionKey);
    const expanded = !collapsed && count > 0;
    const label = name ?? "Unsorted";
    const toggleCollapsed = () =>
      setCollapsedCollectionKeys((current) => {
        const next = new Set(current);
        if (next.has(collectionKey)) next.delete(collectionKey);
        else next.add(collectionKey);
        return next;
      });

    return (
      <section key={collectionKey} aria-label={label} className={`min-w-0 max-w-full rounded-xl border bg-card shadow-sm ${expanded ? "border-primary/30" : "border-border"}`}>
        <div className={`flex items-center gap-1.5 rounded-xl px-2 py-1.5 ${expanded ? "rounded-b-none border-b border-primary/25 bg-primary/10" : ""}`}>
          <button type="button" onClick={toggleCollapsed} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-secondary disabled:opacity-40" aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`} aria-expanded={expanded} disabled={count === 0}>
            {!expanded ? <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" /> : <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />}
          </button>
          {name ? (
            <button
              type="button"
              onClick={() => openPlan(name)}
              className="group flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left transition-all hover:border-primary/20 hover:bg-primary/5 hover:shadow-sm"
              title={`Open "${name}"`}
            >
              <FolderOpen className="h-3.5 w-3.5 flex-shrink-0 text-coral transition-transform group-hover:scale-110" />
              <p className="truncate text-sm font-semibold text-foreground">
                {name} ({count})
              </p>
              <ChevronRight className="ml-auto h-3.5 w-3.5 flex-shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
            </button>
          ) : (
            <p className="min-w-0 flex-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">Unsorted ({count})</p>
          )}
          {name && <ShareMenu collectionName={name} variant="icon" onError={setActionError} />}
        </div>
        {expanded && <div className="flex min-w-0 flex-col gap-4 p-3">{renderSections(name)}</div>}
      </section>
    );
  }

  return (
    <div className="flex h-full w-full min-w-0 flex-col [overflow-wrap:anywhere] border-r border-border/50 bg-card">
      <ConfirmDialog
        open={confirmDeleteCollectionName !== null}
        title="Delete plan?"
        description={`"${confirmDeleteCollectionName}" will be deleted. Anything inside moves to Unsorted.`}
        onConfirm={() => {
          if (confirmDeleteCollectionName) onDeleteCollection(confirmDeleteCollectionName);
          setConfirmDeleteCollectionName(null);
          openPlan(null);
        }}
        onCancel={() => setConfirmDeleteCollectionName(null)}
      />
      <ConfirmDialog
        open={confirmLeave && Boolean(sharedPlan)}
        title="Leave plan?"
        description={`You won't be able to see or edit "${sharedPlan?.name}" anymore. ${sharedPlan?.owner_name || "The owner"} can invite you again.`}
        confirmLabel="Leave"
        onConfirm={() => {
          setConfirmLeave(false);
          if (sharedPlan) onLeaveSharedPlan(sharedPlan);
        }}
        onCancel={() => setConfirmLeave(false)}
      />
      <button type="button" onClick={onShowMap} className="mx-4 my-2 flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-secondary text-sm font-semibold md:hidden">
        <MapPin className="h-4 w-4" /> Map view
      </button>
      {sharedPlan ? renderCollectionDetail(sharedPlan.name) : openCollection !== null ? (
        renderCollectionDetail(openCollection)
      ) : (
        <>
          <div className="flex min-h-16 flex-shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/40 px-4 py-2">
            <div className="flex items-center gap-2">
              <Notebook className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold tracking-tight text-foreground">Plans</h2>
            </div>
            <div className="flex items-center gap-1">
              {totalCount > 0 && <ShareMenu collectionName={null} variant="icon" onError={setActionError} />}
              {totalCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyItinerary()}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  aria-label="Copy itinerary to clipboard"
                  title={copiedItinerary ? "Copied!" : "Copy plans as text"}
                >
                  {copiedItinerary ? <span className="text-[10px] font-semibold">✓</span> : <ClipboardCopy className="h-4 w-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAdding(null);
                  setShowNewCollectionInput((v) => !v);
                }}
                className="flex h-9 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"
              >
                <Plus className="h-4 w-4" /> New plan
              </button>
              <button
                onClick={onClose}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary/60 text-foreground transition-all duration-200 hover:bg-secondary hover:shadow-sm"
                aria-label="Close plans panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {showNewCollectionInput && (
            <div className="flex items-center gap-2 border-b border-border/40 px-4 py-3">
              <input
                autoFocus
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateCollection();
                  if (e.key === "Escape") { setShowNewCollectionInput(false); setNewCollectionName(""); }
                }}
                placeholder="Where are you going? e.g. Lisbon 2027"
                className={`${INPUT_CLASS} min-w-0 flex-1`}
              />
              <button
                type="button"
                onClick={handleCreateCollection}
                disabled={!newCollectionName.trim()}
                className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground shadow-sm disabled:opacity-50"
              >
                Create
              </button>
            </div>
          )}

          {renderBanners()}

          <ScrollArea className="min-h-0 min-w-0 flex-1 overflow-hidden bg-secondary" viewportClassName="[&>div]:!block [&>div]:!w-full [&>div]:!min-w-0 [&>div]:max-w-full">
            <div className="flex flex-col gap-5 p-5">
              {sharedCollections.length > 0 && (
                <section className="space-y-2" aria-label="Shared with you">
                  <h3 className="text-xs font-semibold text-muted-foreground">Shared with you</h3>
                  {sharedCollections.map((plan) => (
                    <button
                      key={plan.collection_id}
                      type="button"
                      onClick={() => onOpenSharedPlan(plan)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-secondary"
                    >
                      <FolderOpen className="h-4 w-4 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{plan.name}</span>
                        {plan.owner_name && <span className="block truncate text-xs text-muted-foreground">{plan.owner_name}</span>}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))}
                </section>
              )}
              {totalCount === 0 && allCollectionNames.length === 0 && sharedCollections.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-primary/20 bg-primary/5 p-4">
                  <p className="text-sm font-semibold text-foreground">Start your first plan</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Tap <span className="font-semibold text-foreground">New plan</span> and name your trip, then add travel, stays and things to do. You can also save places from any trip on the map.
                  </p>
                </div>
              ) : (
                <>
                  {allCollectionNames.map((col) => renderCollectionSection(col))}
                  {hasUnsorted && renderCollectionSection(null)}
                </>
              )}
            </div>
          </ScrollArea>
        </>
      )}
    </div>
  );
}
