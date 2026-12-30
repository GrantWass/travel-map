"use client";

import Image from "next/image";
import { useState } from "react";
import {
  ArrowRight,
  BedDouble,
  Check,
  FolderOpen,
  ImagePlus,
  MapPin,
  Pencil,
  Trash2,
} from "lucide-react";

import ConfirmDialog from "@/components/confirm-dialog";
import PlacePicker from "@/components/place-picker";
import StopItemCard, { ACTIVITY_CARD_CONFIG, LODGING_CARD_CONFIG } from "@/components/stop-item-card";
import { INPUT_CLASS, TEXTAREA_CLASS } from "@/lib/ui-constants";
import { uploadImage, type CustomPlanItem } from "@/lib/api-client";
import { looksLikeLink, unfurlLink } from "@/lib/link-unfurl";
import type { PlaceOption } from "@/lib/client-types";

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

export type StopType = "activity" | "lodging";

function normalizeLink(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

interface MoveMenuProps {
  collections: string[];
  currentCollection: string | null;
  onMove: (collectionName: string | null) => void;
}

export function MoveMenu({ collections, currentCollection, onMove }: MoveMenuProps) {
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

interface StopFormProps {
  defaultType: StopType;
  initial?: CustomPlanItem | null;
  targetCollectionLabel: string | null;
  onSubmit: (payload: CustomItemPayload) => void;
  onCancel: () => void;
}

/** Add/edit form mirroring trip stop properties (title, place, cost, link, notes). */
export function StopForm({ defaultType, initial, targetCollectionLabel, onSubmit, onCancel }: StopFormProps) {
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
export function CustomStopCard({ item, collections, isExpanded, onToggleExpanded, onSave, onDelete, onMove }: CustomStopCardProps) {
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

export function SavedStopActions({ entry, collections, currentCollection, onOpenTrip, onRemove, onMove }: SavedStopActionsProps) {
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
