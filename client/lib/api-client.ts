import type {
  CreateTripPayload,
  UpdateTripPayload,
  SessionResponse,
  SmsInvite,
  TripComment,
  User,
  Trip,
  TripCollaborator,
  FriendshipRecord,
  TripActivity,
  TripLodging,
  FriendshipsResponse,
  UserProfileResponse,
} from "@/lib/api-types";
import { supabase } from "@/lib/supabase";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:5001";
const AUTH_TOKEN_KEY = "travel-map.auth-token.v1";

// --- Auth token helpers ---

function readAuthToken(): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null) {
  if (typeof window === "undefined") {
    return;
  }

  // Invalidate the Supabase session cache on logout.
  if (!token) {
    _cachedToken = null;
  }

  try {
    if (!token) {
      window.localStorage.removeItem(AUTH_TOKEN_KEY);
      return;
    }

    window.localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // Ignore storage failures.
  }
}

// --- Perf: cache Supabase session to avoid an async SDK call on every request ---

let _cachedToken: { value: string; expiresAt: number } | null = null;

async function resolveAuthToken(): Promise<string | null> {
  const now = Date.now();
  if (_cachedToken && now < _cachedToken.expiresAt) {
    return _cachedToken.value;
  }

  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      // Cache for 50 s — well within the 1-hour Supabase token lifetime.
      _cachedToken = { value: session.access_token, expiresAt: now + 50_000 };
      return session.access_token;
    }
  } catch {
    // Supabase unavailable (e.g. SSR) — fall through to legacy token.
  }

  _cachedToken = null;
  return readAuthToken();
}

// --- Perf: deduplicate concurrent GET requests ---

const _inflight = new Map<string, Promise<unknown>>();

// --- Core fetch wrapper ---

class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function _doRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const authToken = await resolveAuthToken();
  if (authToken && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...init,
    headers,
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.message === "string"
          ? payload.message
          : `Request failed (${response.status})`;
    throw new ApiError(message, response.status);
  }

  return payload as T;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();

  if (method === "GET") {
    const existing = _inflight.get(path);
    if (existing) return existing as Promise<T>;
  }

  const promise = _doRequest<T>(path, init);

  if (method === "GET") {
    _inflight.set(path, promise);
    void promise.then(() => _inflight.delete(path), () => _inflight.delete(path));
  }

  return promise;
}

const PLACEHOLDER_TRIP_IMAGE = "/placeholder-trip.svg";

// --- Session ---

export async function getSession(): Promise<SessionResponse> {
  try {
    return await requestJson<SessionResponse>("/me", { method: "GET" });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return { authenticated: false };
    }
    throw error;
  }
}

export async function logoutSession(): Promise<void> {
  await requestJson<{ message: string }>("/logout", { method: "POST" });
}

// --- Profile ---

export async function updateProfileSettings(payload: {
  name?: string;
  bio?: string;
  college?: string;
  profile_image_url?: string;
}) {
  return requestJson<{ message: string; user: User }>("/profile/update", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// --- Trips ---

export interface MapBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

function appendBounds(params: URLSearchParams, bounds?: MapBounds): void {
  if (!bounds) return;
  params.set("min_lat", bounds.minLat.toFixed(4));
  params.set("max_lat", bounds.maxLat.toFixed(4));
  params.set("min_lng", bounds.minLng.toFixed(4));
  params.set("max_lng", bounds.maxLng.toFixed(4));
}

export async function getPublicTrips(bounds?: MapBounds): Promise<Trip[]> {
  const params = new URLSearchParams();
  params.set("include_children", "false");
  params.set("public_only", "true");
  appendBounds(params, bounds);
  const data = await requestJson<{ trips: Trip[] }>(
    `/trips?${params.toString()}`,
    { method: "GET" },
  );
  return data.trips;
}

export async function getDeferredTripIds(bounds?: MapBounds): Promise<number[]> {
  const params = new URLSearchParams();
  appendBounds(params, bounds);
  const data = await requestJson<{ trip_ids: number[] }>(`/trips/deferred-ids?${params.toString()}`, { method: "GET" });
  return data.trip_ids;
}

export async function getTrip(tripId: number): Promise<Trip> {
  const data = await requestJson<{ trip: Trip }>(`/trips/${tripId}`, { method: "GET" });

  return {
    ...data.trip,
    description: data.trip.description || "No trip description yet.",
    thumbnail_url: data.trip.thumbnail_url || PLACEHOLDER_TRIP_IMAGE,
  };
}

export async function createTrip(payload: CreateTripPayload): Promise<Trip> {
  const data = await requestJson<{ trip: Trip }>("/trips", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.trip;
}

export async function updateTrip(tripId: number, payload: UpdateTripPayload): Promise<Trip> {
  const data = await requestJson<{ trip: Trip }>(`/trips/${tripId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  return data.trip;
}

/**
 * Fetches full trip details including children (activities, lodgings, tags, comments)
 * Use after initial lightweight load for better performance
 */
export async function getTripFull(tripId: number): Promise<Trip> {
  const params = new URLSearchParams();
  params.set("include_children", "true");
  const data = await requestJson<{ trip: Trip }>(`/trips/${tripId}?${params.toString()}`, { method: "GET" });
  return data.trip;
}

/**
 * Fetches multiple trips with all children (activities, lodgings, tags, comments)
 * Pass trip IDs to hydrate them in a single batch request
 */
export async function getTripsBatch(tripIds: number[]): Promise<Trip[]> {
  if (tripIds.length === 0) {
    return [];
  }
  const params = new URLSearchParams();
  params.set("ids", tripIds.join(","));
  const data = await requestJson<{ trips: Trip[] }>(`/trips/batch?${params.toString()}`, { method: "GET" });
  return data.trips;
}

interface TripChildrenBatchEntry {
  trip_id: number;
  tags: string[];
  lodgings: Trip["lodgings"];
  activities: Trip["activities"];
  comments: Trip["comments"];
  collaborators: Trip["collaborators"];
}

export async function getTripChildrenBatch(tripIds: number[]): Promise<TripChildrenBatchEntry[]> {
  if (tripIds.length === 0) {
    return [];
  }
  const params = new URLSearchParams();
  params.set("ids", tripIds.join(","));
  const data = await requestJson<{ children: TripChildrenBatchEntry[] }>(
    `/trips/children-batch?${params.toString()}`,
    { method: "GET" },
  );
  return data.children;
}

// --- Uploads ---

export async function uploadImage(file: File, folder = "trips"): Promise<string> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("folder", folder);

  const headers = new Headers();
  // Use Supabase token first (same logic as requestJson), fall back to legacy token.
  const authToken = await resolveAuthToken();
  if (authToken) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const response = await fetch(`${API_BASE_URL}/uploads/images`, {
    method: "POST",
    credentials: "include",
    headers,
    body: formData,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof payload?.error === "string"
        ? payload.error
        : typeof payload?.message === "string"
          ? payload.message
          : `Upload failed (${response.status})`;
    throw new ApiError(message, response.status);
  }

  if (typeof payload?.url !== "string" || !payload.url.trim()) {
    throw new ApiError("Upload response did not include image URL", 500);
  }

  return payload.url;
}

// --- Trip details ---

export async function getTripComments(tripId: number): Promise<TripComment[]> {
  const data = await requestJson<{ comments: TripComment[] }>(`/trips/${tripId}/comments`, {
    method: "GET",
  });
  return data.comments;
}

export async function createTripComment(tripId: number, body: string): Promise<TripComment> {
  const data = await requestJson<{ message: string; comment: TripComment }>(`/trips/${tripId}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
  return data.comment;
}

export async function getLikedTripIds(): Promise<number[]> {
  const data = await requestJson<{ trip_ids: number[] }>("/users/me/likes");
  return data.trip_ids ?? [];
}

export async function likeTrip(tripId: number): Promise<{ trip_id: number; like_count: number }> {
  return requestJson<{ trip_id: number; like_count: number }>(`/trips/${tripId}/likes`, {
    method: "POST",
  });
}

export async function unlikeTrip(tripId: number): Promise<{ trip_id: number; like_count: number }> {
  return requestJson<{ trip_id: number; like_count: number }>(`/trips/${tripId}/likes`, {
    method: "DELETE",
  });
}

export async function addTripCollaborator(
  tripId: number,
  collaboratorUserId: number,
): Promise<{ message: string; trip_id: number; collaborator: TripCollaborator }> {
  return requestJson<{ message: string; trip_id: number; collaborator: TripCollaborator }>(
    `/trips/${tripId}/collaborators`,
    {
      method: "POST",
      body: JSON.stringify({ collaborator_user_id: collaboratorUserId }),
    },
  );
}

export async function deleteTrip(tripId: number) {
  return requestJson<{ message: string }>(`/trips/${tripId}`, {
    method: "DELETE",
  });
}

// --- Onboarding ---

export async function markOnboardingComplete(stepIds: string[]): Promise<void> {
  await requestJson<{ message: string }>("/users/me/onboarding", {
    method: "PATCH",
    body: JSON.stringify({ completed_step_ids: stepIds }),
  });
}

// --- User profiles ---

export async function getUserProfile(userId: number): Promise<UserProfileResponse> {
  return requestJson<UserProfileResponse>(`/users/${userId}/profile`, { method: "GET" });
}

export function toUserProfileFromApi(profileResponse: UserProfileResponse): User {
  // Fix: parentheses required so .split() runs on the name string, not on "".
  const initials = (profileResponse.user.name || "")
      .split(" ")
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  return {
      user_id: profileResponse.user.user_id,
      name: profileResponse.user.name || "Traveler",
      email: profileResponse.user.email,
      bio: profileResponse.user.bio || "Traveler sharing experiences from the road.",
      verified: profileResponse.user.verified,
      college: profileResponse.user.college || "—",
      profile_image_url: profileResponse.user.profile_image_url,
      trips: profileResponse.trips || null,
      initials,
  };
}

// --- SMS invites ---

export async function createInviteLink() {
  return requestJson<{ message: string; invite: Pick<SmsInvite, "invite_token"> }>("/sms-invites/link", {
    method: "POST",
  });
}

export async function claimSmsInvite(inviteToken: string) {
  return requestJson<{ message: string; invite: SmsInvite }>("/sms-invites/claim", {
    method: "POST",
    body: JSON.stringify({ invite_token: inviteToken }),
  });
}

// --- Friendships ---

export async function createFriendRequest(addresseeId: number) {
  return requestJson<{ message: string; friendship: FriendshipRecord }>("/friendships", {
    method: "POST",
    body: JSON.stringify({ addressee_id: addresseeId }),
  });
}

export async function respondFriendRequest(friendshipId: number, status: "accepted" | "declined" | "pending") {
  return requestJson<{ message: string; friendship: FriendshipRecord }>(`/friendships/${friendshipId}/respond`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

export async function getFriendships() {
  return requestJson<FriendshipsResponse>("/friendships", { method: "GET" });
}

export async function searchUsers(q: string) {
  const params = new URLSearchParams();
  params.set("q", q);
  return requestJson<{ users: { user_id: number; name: string; profile_image_url?: string; bio?: string }[] }>(`/users/search?${params.toString()}`, { method: "GET" });
}

// --- Plans ---

export interface SavedPlanItem {
  item_type: "activity" | "lodging";
  item_id: number;
  collection_name: string | null;
}

export interface CustomPlanItem {
  custom_item_id: number;
  title: string | null;
  notes: string | null;
  address: string | null;
  cost: string | null;
  collection_name: string | null;
  link_url?: string | null;
  item_type?: "activity" | "lodging";
  description?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  thumbnail_url?: string | null;
}

export interface PlanCollectionDetail {
  name: string;
  start_date: string | null;
  end_date: string | null;
}

export interface SharedPlanCollection {
  collection_id: number;
  name: string;
  owner_name: string | null;
}

export interface PlanEditor {
  user_id: number;
  name: string | null;
}

type SharedStopDetails = { trip_title: string | null; trip_thumbnail: string | null };

interface SavedPlans {
  saved_activity_ids: number[];
  saved_lodging_ids: number[];
  saved_items: SavedPlanItem[];
  custom_items?: CustomPlanItem[];
  journeys?: PlanJourney[];
  collections: string[];
  collection_details?: PlanCollectionDetail[];
  shared_collections?: SharedPlanCollection[];
  shared_activity_stops?: (TripActivity & SharedStopDetails)[];
  shared_lodging_stops?: (TripLodging & SharedStopDetails)[];
}

function planPath(path: string, sharedCollectionId?: number): string {
  return `/users/me/plans${path}${sharedCollectionId === undefined ? "" : `?shared_collection=${sharedCollectionId}`}`;
}

export async function getPlanEditors(collectionName: string) {
  return requestJson<{ editors: PlanEditor[] }>(
    `/users/me/plans/collaborators?collection_name=${encodeURIComponent(collectionName)}`,
  );
}

export async function updatePlanEditorInvite(
  collectionName: string,
  action: { token: string; previous_token?: string; replace?: boolean } | { cancel: true },
) {
  return requestJson<{ pending: boolean; created: boolean; reusable: boolean }>("/users/me/plans/editor-invite", {
    method: "cancel" in action ? "DELETE" : "POST",
    body: JSON.stringify({ collection_name: collectionName, ...action }),
  });
}

export async function acceptPlanEditorInvite(token: string) {
  return requestJson<{ joined: true }>("/users/me/plans/editor-invite/accept", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

/** Give up editing access to someone else's plan. */
export async function leaveSharedPlan(collectionId: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(`/users/me/plans/shared/${collectionId}/membership`, { method: "DELETE" });
}

export async function updatePlanEditor(collectionName: string, userId: number, method: "POST" | "DELETE") {
  return requestJson<{ editors: PlanEditor[] }>("/users/me/plans/collaborators", {
    method,
    body: JSON.stringify({ collection_name: collectionName, user_id: userId }),
  });
}

export async function getSavedPlans(sharedCollectionId?: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath("", sharedCollectionId), { method: "GET" });
}

export async function toggleSavedActivity(
  activityId: number,
  collectionName?: string | null,
  sharedCollectionId?: number,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath(`/activities/${activityId}`, sharedCollectionId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection_name: collectionName ?? null }),
  });
}

export async function toggleSavedLodging(
  lodgeId: number,
  collectionName?: string | null,
  sharedCollectionId?: number,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath(`/lodgings/${lodgeId}`, sharedCollectionId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection_name: collectionName ?? null }),
  });
}

export async function createPlanCollection(name: string): Promise<SavedPlans> {
  return requestJson<SavedPlans>("/users/me/plans/collections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function deletePlanCollection(name: string): Promise<SavedPlans> {
  return requestJson<SavedPlans>(`/users/me/plans/collections/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

export async function moveActivityToCollection(
  activityId: number,
  collectionName: string | null,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(`/users/me/plans/activities/${activityId}/collection`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection_name: collectionName }),
  });
}

export async function moveLodgingToCollection(
  lodgeId: number,
  collectionName: string | null,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(`/users/me/plans/lodgings/${lodgeId}/collection`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ collection_name: collectionName }),
  });
}

// --- Notifications ---

export async function getUnreadCommentCounts() {
  return requestJson<{ unread_count: number; unread_count_by_trip: Record<string, number> }>(
    "/users/me/notifications/comments/unread-count",
    { method: "GET" },
  );
}

export async function markTripCommentsRead() {
  return requestJson<{ message: string; last_seen_at: string | null }>(
    "/users/me/notifications/comments/mark-read",
    { method: "POST" },
  );
}

export { ApiError };

// ── Custom plan items (user-authored, not tied to a trip) ────────────────────

export async function addCustomPlanItem(payload: {
  title: string;
  notes?: string;
  address?: string;
  cost?: string;
  collection_name?: string | null;
  item_type?: "activity" | "lodging";
  description?: string;
  latitude?: number | null;
  longitude?: number | null;
  thumbnail_url?: string | null;
}, sharedCollectionId?: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath("/custom-items", sharedCollectionId), {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateCustomPlanItem(
  customItemId: number,
  payload: {
    title?: string;
    notes?: string | null;
    address?: string | null;
    cost?: string | null;
    item_type?: "activity" | "lodging";
    description?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    thumbnail_url?: string | null;
  },
  sharedCollectionId?: number,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath(`/custom-items/${customItemId}`, sharedCollectionId), {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function deleteCustomPlanItem(customItemId: number, sharedCollectionId?: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath(`/custom-items/${customItemId}`, sharedCollectionId), {
    method: "DELETE",
  });
}

export async function moveCustomPlanItemToCollection(
  customItemId: number,
  collectionName: string | null,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(`/users/me/plans/custom-items/${customItemId}/collection`, {
    method: "PATCH",
    body: JSON.stringify({ collection_name: collectionName }),
  });
}

// ── Plan flights ─────────────────────────────────────────────────────────────

export interface FlightLeg {
  airline_code?: string | null;
  airline?: string | null;
  flight_number?: string | null;
  origin_code: string;
  destination_code: string;
  departure_date: string;
  departure_time?: string | null;
  arrival_date?: string | null;
  arrival_time?: string | null;
}

export type JourneyMode = "flight" | "drive" | "ferry" | "bus" | "train";

/** Any way of getting between two places in a plan. Mode decides which fields matter. */
export interface PlanJourney {
  journey_id: number;
  collection_name: string | null;
  mode: JourneyMode;
  origin_label: string | null;
  origin_code: string | null;
  origin_address: string | null;
  origin_latitude: number | null;
  origin_longitude: number | null;
  destination_label: string | null;
  destination_code: string | null;
  destination_address: string | null;
  destination_latitude: number | null;
  destination_longitude: number | null;
  /** Airline, ferry line, bus or rail company. */
  operator: string | null;
  /** Flight number, route, train number. */
  service_number: string | null;
  depart_date: string | null;
  depart_time: string | null;
  return_date: string | null;
  outbound_legs: FlightLeg[];
  return_legs: FlightLeg[];
  price: string | null;
  price_minor: number | null;
  currency: string | null;
  link_url: string | null;
  notes: string | null;
  distance_meters: number | null;
  duration_seconds: number | null;
}

export type PlanJourneyPayload = Partial<Omit<PlanJourney, "journey_id">>;

export async function addPlanJourney(payload: PlanJourneyPayload, sharedCollectionId?: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath("/journeys", sharedCollectionId), { method: "POST", body: JSON.stringify(payload) });
}

/** Edits a journey; pass only `collection_name` to move it to another plan. */
export async function updatePlanJourney(journeyId: number, payload: PlanJourneyPayload, sharedCollectionId?: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath(`/journeys/${journeyId}`, sharedCollectionId), { method: "PUT", body: JSON.stringify(payload) });
}

export async function deletePlanJourney(journeyId: number, sharedCollectionId?: number): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath(`/journeys/${journeyId}`, sharedCollectionId), { method: "DELETE" });
}

// ── Route estimates ──────────────────────────────────────────────────────────

export async function estimatePlanDrive(
  origin: { origin_latitude: number; origin_longitude: number },
  destination: { destination_latitude: number; destination_longitude: number },
): Promise<{ distance_meters: number | null; duration_seconds: number | null }> {
  const authToken = await resolveAuthToken();
  const response = await fetch("/api/routes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({
      origin: { latitude: origin.origin_latitude, longitude: origin.origin_longitude },
      destination: { latitude: destination.destination_latitude, longitude: destination.destination_longitude },
    }),
  });
  const payload = await response.json() as {
    distance_meters?: number | null;
    duration_seconds?: number | null;
    error?: string;
  };
  if (!response.ok) {
    throw new ApiError(payload.error ?? "Could not calculate this drive.", response.status);
  }
  return {
    distance_meters: payload.distance_meters ?? null,
    duration_seconds: payload.duration_seconds ?? null,
  };
}

// ── Trip itineraries ─────────────────────────────────────────────────────────

export interface ItineraryItem {
  itinerary_item_id: number;
  trip_id: number;
  day_date: string | null;
  position: number;
  activity_id: number | null;
  title: string | null;
  notes: string | null;
}

/** Client-side draft item; id is assigned server-side on save. */
export interface ItineraryDraftItem {
  day_date: string | null;
  activity_id?: number | null;
  title?: string | null;
  notes?: string | null;
}

export async function getTripItinerary(tripId: number): Promise<ItineraryItem[]> {
  const data = await requestJson<{ items: ItineraryItem[] }>(`/trips/${tripId}/itinerary`, {
    method: "GET",
  });
  return data.items;
}

export async function saveTripItinerary(
  tripId: number,
  items: ItineraryDraftItem[],
): Promise<ItineraryItem[]> {
  const data = await requestJson<{ items: ItineraryItem[] }>(`/trips/${tripId}/itinerary`, {
    method: "PUT",
    body: JSON.stringify({ items }),
  });
  return data.items;
}

export type PlanItinerarySourceType = "activity" | "lodging" | "custom" | "journey";

export interface PlanItineraryItem {
  plan_itinerary_item_id: number;
  day_date: string | null;
  position: number;
  schedule_type: "time" | "night";
  start_time: string | null;
  end_time: string | null;
  end_day_date: string | null;
  source_type: PlanItinerarySourceType | null;
  source_id: number | null;
  title: string | null;
}

export type PlanItineraryDraftItem = Omit<PlanItineraryItem, "plan_itinerary_item_id" | "position">;

export interface PlanItinerary {
  revision?: string;
  items: PlanItineraryItem[];
  start_date: string | null;
  end_date: string | null;
}

export async function getPlanItinerary(collectionName: string, sharedCollectionId?: number): Promise<PlanItinerary> {
  return requestJson<PlanItinerary>(
    planPath(`/collections/${encodeURIComponent(collectionName)}/itinerary`, sharedCollectionId),
  );
}

export async function savePlanItinerary(
  collectionName: string,
  items: PlanItineraryDraftItem[],
  startDate: string | null,
  endDate: string | null,
  sharedCollectionId?: number,
  revision?: string,
): Promise<PlanItinerary> {
  const body = JSON.stringify({ items, start_date: startDate, end_date: endDate, revision });
  return requestJson<PlanItinerary>(
    planPath(`/collections/${encodeURIComponent(collectionName)}/itinerary`, sharedCollectionId),
    // Finishes even if the page is closed meanwhile; browsers only allow that for small bodies.
    { method: "PUT", body, keepalive: body.length < 15_000 },
  );
}


// ── Plan sharing ─────────────────────────────────────────────────────────────

export interface SharedPlanStop {
  /** Matches an itinerary item to its stop. */
  source_type?: PlanItinerarySourceType;
  source_id?: number;
  title: string | null;
  address: string | null;
  thumbnail_url: string | null;
  cost: number | null;
  link_url?: string | null;
  description?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface SharedPlanGroup {
  name: string;
  activities: SharedPlanStop[];
  lodgings: SharedPlanStop[];
  journeys?: PlanJourney[];
  itinerary?: PlanItinerary;
}

export interface SharedPlan {
  owner_name: string | null;
  scope: string | null;
  groups: SharedPlanGroup[];
}

export async function createPlanShare(collectionName: string | null): Promise<{ share_token: string }> {
  return requestJson<{ share_token: string }>("/users/me/plans/share", {
    method: "POST",
    body: JSON.stringify({ collection_name: collectionName }),
  });
}

export async function getPlanShare(collectionName: string | null): Promise<{ share_token: string | null }> {
  const query = collectionName === null ? "" : `?collection_name=${encodeURIComponent(collectionName)}`;
  return requestJson<{ share_token: string | null }>(`/users/me/plans/share${query}`, { method: "GET" });
}

export async function revokePlanShare(collectionName: string | null): Promise<{ revoked: number }> {
  return requestJson<{ revoked: number }>("/users/me/plans/share", {
    method: "DELETE",
    body: JSON.stringify({ collection_name: collectionName }),
  });
}

export async function updatePlanCollectionDates(
  collectionName: string,
  startDate: string | null,
  endDate: string | null,
  sharedCollectionId?: number,
): Promise<SavedPlans> {
  return requestJson<SavedPlans>(planPath("/collection-dates", sharedCollectionId), {
    method: "PATCH",
    body: JSON.stringify({ collection_name: collectionName, start_date: startDate, end_date: endDate }),
  });
}

export async function getSharedPlan(token: string): Promise<SharedPlan> {
  return requestJson<SharedPlan>(`/plans/shared/${encodeURIComponent(token)}`);
}
