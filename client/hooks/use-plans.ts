import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { PlansSidebarPanelProps } from "@/components/plans-sidebar-panel";
import {
  addCustomPlanItem,
  addPlanJourney,
  createPlanCollection,
  deleteCustomPlanItem,
  deletePlanCollection,
  deletePlanJourney,
  getSavedPlans,
  leaveSharedPlan,
  moveActivityToCollection,
  moveCustomPlanItemToCollection,
  moveLodgingToCollection,
  toggleSavedActivity,
  toggleSavedLodging,
  updateCustomPlanItem,
  updatePlanCollectionDates,
  updatePlanJourney,
  type CustomPlanItem,
  type SavedPlans,
  type SharedPlanCollection,
} from "@/lib/api-client";
import type { TripActivity, TripLodging } from "@/lib/api-types";
import { hasCoordinates } from "@/lib/map-geography";
import { ALL_PLANS_COLLECTION_SCOPE, useTripMapStore } from "@/stores/trip-map-store";

interface UsePlansParams {
  userId: number | null;
  panelOpen: boolean;
  onRequireAuth: () => void;
}

/** A place the user added themselves, shaped like a trip's stop. Its id is negative so it can't clash with one. */
function customStop(item: CustomPlanItem & { latitude: number; longitude: number }) {
  return {
    trip_id: 0,
    address: item.address,
    thumbnail_url: item.thumbnail_url ?? null,
    title: item.title,
    description: item.description || item.notes,
    link_url: item.link_url,
    latitude: item.latitude,
    longitude: item.longitude,
    cost: null,
  };
}

/** The user's plans, or the friend's plan they have open: loading, editing, and what the map shows of them. */
export function usePlans({ userId, panelOpen, onRequireAuth }: UsePlansParams) {
  const trips = useTripMapStore((state) => state.trips);
  const savedActivityIds = useTripMapStore((state) => state.savedActivityIds);
  const savedLodgingIds = useTripMapStore((state) => state.savedLodgingIds);
  const savedItems = useTripMapStore((state) => state.savedItems);
  const customItems = useTripMapStore((state) => state.customItems);
  const journeys = useTripMapStore((state) => state.journeys);
  const collections = useTripMapStore((state) => state.collections);
  const collectionDetails = useTripMapStore((state) => state.collectionDetails);
  const selectedCollection = useTripMapStore((state) => state.selectedCollection);
  const setPlans = useTripMapStore((state) => state.setPlans);
  const setSelectedCollection = useTripMapStore((state) => state.setSelectedCollection);
  const toggleSavedId = useTripMapStore((state) => state.toggleSavedId);
  const getSavedActivities = useTripMapStore((state) => state.getSavedActivities);
  const getSavedLodgings = useTripMapStore((state) => state.getSavedLodgings);

  const [error, setError] = useState<string | null>(null);
  const [mapFocusKey, setMapFocusKey] = useState(0);
  const [mapFocusPoints, setMapFocusPoints] = useState<[number, number][] | null>(null);
  const [openItemKey, setOpenItemKey] = useState<string | null>(null);
  /** Phones show the list or the map, not both. */
  const [mobileMap, setMobileMap] = useState(false);
  const [sharedCollections, setSharedCollections] = useState<{
    userId: number | null;
    plans: SharedPlanCollection[];
  }>({ userId: null, plans: [] });
  const [openedSharedPlan, setSharedPlan] = useState<{
    userId: number;
    collection: SharedPlanCollection;
    plans: SavedPlans;
  } | null>(null);
  const sharedPlanRequest = useRef(0);
  const sharedPlan = panelOpen && openedSharedPlan?.userId === userId ? openedSharedPlan : null;
  const sharedId = sharedPlan?.collection.collection_id;

  /** Opens a plan item (or none) and centers the map on its places, or on the whole plan when it has none. */
  const openItem = useCallback((key: string | null, points: [number, number][] = []) => {
    setOpenItemKey(key);
    setMapFocusPoints(points.length > 0 ? points : null);
    if (points.length === 0) setMapFocusKey((current) => current + 1);
  }, []);

  const applyPlans = useCallback((plans: SavedPlans) => {
    setPlans(plans);
    if (plans.shared_collections) setSharedCollections({ userId, plans: plans.shared_collections });
  }, [setPlans, userId]);

  useEffect(() => {
    if (userId === null) return;
    let cancelled = false;
    getSavedPlans()
      .then((plans) => { if (!cancelled) applyPlans(plans); })
      .catch(() => {
        // A failed refresh leaves the current plan list in place.
      });
    return () => { cancelled = true; };
  }, [applyPlans, userId, panelOpen]);

  useEffect(() => {
    if (panelOpen) return;
    setMobileMap(false);
    setMapFocusPoints(null);
    setOpenItemKey(null);
    sharedPlanRequest.current += 1;
    setSharedPlan(null);
  }, [panelOpen]);

  async function openSharedPlan(collection: SharedPlanCollection) {
    if (userId === null) return;
    const requestId = ++sharedPlanRequest.current;
    setError(null);
    try {
      const plans = await getSavedPlans(collection.collection_id);
      if (sharedPlanRequest.current !== requestId) return;
      setSharedPlan({ userId, collection, plans });
      openItem(null);
    } catch {
      if (sharedPlanRequest.current === requestId) setError("Could not open this shared plan. Check that you still have access.");
    }
  }

  function closeSharedPlan() {
    sharedPlanRequest.current += 1;
    setSharedPlan(null);
    setError(null);
    setSelectedCollection(ALL_PLANS_COLLECTION_SCOPE);
    openItem(null);
  }

  function editSharedPlan(operation: () => Promise<SavedPlans>) {
    setError(null);
    void operation().then((plans) => {
      setSharedPlan((current) => current && current.userId === userId && current.collection.collection_id === sharedId
        ? { ...current, plans }
        : current);
    }).catch(() => {
      setError("Could not update this shared plan. Check that you still have access.");
    });
  }

  const editOwnPlans = useCallback((operation: () => Promise<SavedPlans>, undo?: () => void) => {
    void operation().then(applyPlans).catch(() => {
      undo?.();
      setError("Could not update plans right now. Please try again.");
      window.setTimeout(() => setError(null), 4000);
    });
  }, [applyPlans]);

  const edit = (operation: () => Promise<SavedPlans>) => (sharedPlan ? editSharedPlan : editOwnPlans)(operation);

  /** Saves a trip's stop to the user's own plans, or takes it out. Shows right away, and is undone if it fails. */
  const toggleSaved = useCallback((type: "activity" | "lodging", id: number, collectionName?: string | null) => {
    if (userId === null) {
      onRequireAuth();
      return;
    }
    const save = type === "activity" ? toggleSavedActivity : toggleSavedLodging;
    toggleSavedId(type, id);
    editOwnPlans(() => save(id, collectionName), () => toggleSavedId(type, id));
  }, [editOwnPlans, onRequireAuth, toggleSavedId, userId]);

  // Memoized so moving the map doesn't rebuild every plan marker (and close its popup).
  const savedActivities = useMemo(() => sharedPlan
    ? (sharedPlan.plans.shared_activity_stops ?? []).map((activity) => ({
      activity,
      tripId: activity.trip_id,
      tripTitle: activity.trip_title ?? "Trip",
      tripThumbnail: activity.trip_thumbnail ?? "",
      collectionName: sharedPlan.collection.name,
    }))
    : getSavedActivities(),
  // The getter reads these from the store.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [sharedPlan, getSavedActivities, trips, savedActivityIds, savedItems]);
  const savedLodgings = useMemo(() => sharedPlan
    ? (sharedPlan.plans.shared_lodging_stops ?? []).map((lodging) => ({
      lodging,
      tripId: lodging.trip_id,
      tripTitle: lodging.trip_title ?? "Trip",
      tripThumbnail: lodging.trip_thumbnail ?? "",
      collectionName: sharedPlan.collection.name,
    }))
    : getSavedLodgings(),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [sharedPlan, getSavedLodgings, trips, savedLodgingIds, savedItems]);
  const visibleCustomItems = useMemo(() => sharedPlan ? sharedPlan.plans.custom_items ?? [] : customItems, [sharedPlan, customItems]);
  const visibleJourneys = useMemo(() => sharedPlan ? sharedPlan.plans.journeys ?? [] : journeys, [sharedPlan, journeys]);

  const mapCollection = sharedPlan?.collection.name ?? selectedCollection;
  const mapItems = useMemo(() => {
    const onMap = (collectionName: string | null) => mapCollection !== null
      && (mapCollection === ALL_PLANS_COLLECTION_SCOPE || (collectionName ?? "") === mapCollection);
    const custom = visibleCustomItems.filter((item) => onMap(item.collection_name)).filter(hasCoordinates);
    return {
      collectionActivities: [
        ...custom.filter((item) => item.item_type !== "lodging").map((item): TripActivity => ({ ...customStop(item), activity_id: -item.custom_item_id, location: null })),
        ...savedActivities.filter((entry) => onMap(entry.collectionName)).map((entry) => entry.activity),
      ],
      collectionLodgings: [
        ...custom.filter((item) => item.item_type === "lodging").map((item): TripLodging => ({ ...customStop(item), lodge_id: -item.custom_item_id })),
        ...savedLodgings.filter((entry) => onMap(entry.collectionName)).map((entry) => entry.lodging),
      ],
      collectionJourneys: visibleJourneys.filter((journey) => onMap(journey.collection_name)),
    };
  }, [mapCollection, savedActivities, savedLodgings, visibleCustomItems, visibleJourneys]);

  const panelProps: Omit<PlansSidebarPanelProps, "onClose" | "onOpenTrip" | "mapCoversList"> = {
    error,
    sharedPlan: sharedPlan?.collection,
    sharedCollections: sharedCollections.userId === userId ? sharedCollections.plans : [],
    savedActivities,
    savedLodgings,
    customItems: visibleCustomItems,
    journeys: visibleJourneys,
    collections: sharedPlan?.plans.collections ?? collections,
    collectionDetails: sharedPlan?.plans.collection_details ?? collectionDetails,
    openItemKey,
    onOpenItem: openItem,
    onSelectCollection: (scope) => {
      setSelectedCollection(scope);
      openItem(null);
    },
    onOpenSharedPlan: (plan) => void openSharedPlan(plan),
    onCloseSharedPlan: closeSharedPlan,
    onLeaveSharedPlan: (plan) => editOwnPlans(async () => {
      const plans = await leaveSharedPlan(plan.collection_id);
      closeSharedPlan();
      return plans;
    }),
    onAddCustomItem: (payload) => edit(() => addCustomPlanItem(payload, sharedId)),
    onUpdateCustomItem: (itemId, patch) => edit(() => updateCustomPlanItem(itemId, patch, sharedId)),
    onDeleteCustomItem: (itemId) => edit(() => deleteCustomPlanItem(itemId, sharedId)),
    onAddJourney: (payload) => edit(() => addPlanJourney(payload, sharedId)),
    onUpdateJourney: (journeyId, patch) => edit(() => updatePlanJourney(journeyId, patch, sharedId)),
    onDeleteJourney: (journeyId) => edit(() => deletePlanJourney(journeyId, sharedId)),
    onUpdateCollectionDates: (name, startDate, endDate) => edit(() => updatePlanCollectionDates(name, startDate, endDate, sharedId)),
    onToggleSavedActivity: (id) => sharedPlan
      ? editSharedPlan(() => toggleSavedActivity(id, sharedPlan.collection.name, sharedId))
      : toggleSaved("activity", id),
    onToggleSavedLodging: (id) => sharedPlan
      ? editSharedPlan(() => toggleSavedLodging(id, sharedPlan.collection.name, sharedId))
      : toggleSaved("lodging", id),
    // Moving between plans is only offered in the user's own.
    onCreateCollection: (name) => editOwnPlans(() => createPlanCollection(name)),
    onDeleteCollection: (name) => editOwnPlans(() => deletePlanCollection(name)),
    onMoveActivity: (id, collectionName) => editOwnPlans(() => moveActivityToCollection(id, collectionName)),
    onMoveLodging: (id, collectionName) => editOwnPlans(() => moveLodgingToCollection(id, collectionName)),
    onMoveCustomItem: (itemId, collectionName) => editOwnPlans(() => moveCustomPlanItemToCollection(itemId, collectionName)),
  };

  return {
    collections,
    /** Remounts the panel when switching between the user's plans and a shared one. */
    panelKey: sharedId ?? "personal",
    panelProps,
    mapProps: {
      ...mapItems,
      collectionFocusKey: mapFocusKey,
      collectionFocusPoints: mapFocusPoints,
      openCollectionItemKey: openItemKey,
      onOpenCollectionItem: openItem,
    },
    mobileMap,
    setMobileMap,
    toggleMobileMap: () => {
      if (!mobileMap && !mapFocusPoints) openItem(openItemKey);
      setMobileMap(!mobileMap);
    },
    closeSharedPlan,
    toggleSaved,
  };
}
