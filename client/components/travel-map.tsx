"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { CircleUser, MapPin, Notebook, RefreshCw, Search, X, Users } from "lucide-react";

import PlansSidebarPanel from "@/components/plans-sidebar-panel";
import SearchSidebarPanel from "@/components/search-sidebar-panel";
import SidebarPanel from "@/components/sidebar-panel";
import SignupRequiredModal from "@/components/signup-required-modal";
import TripAddMenu from "@/components/trip-add-menu";
import BrandNameButton from "@/components/brand-name-button";
import MobileNavigation from "@/components/mobile-navigation";
import StatusToast from "@/components/status-toast";

// Interaction-only modals load on demand to keep the initial bundle small.
const UserProfileModal = dynamic(() => import("@/components/user-profile-modal"));
const FriendsModal = dynamic(() => import("@/components/friends-modal"));

import OwnerFilterSlider from "@/components/owner-filter-slider";
import { buildSignupHref, getInviteTokenFromSearch, getStoredInviteToken, persistInviteToken } from "@/lib/auth-navigation";
import { toUserProfileFromApi, addCustomPlanItem, addPlanJourney, deletePlanJourney, leaveSharedPlan, updatePlanJourney, createPlanCollection, deleteCustomPlanItem, deletePlanCollection, deleteTrip, getUnreadCommentCounts, getSavedPlans, getTripFull, getUserProfile, markTripCommentsRead, moveActivityToCollection, moveCustomPlanItemToCollection, moveLodgingToCollection, updateCustomPlanItem, updatePlanCollectionDates, toggleSavedActivity as toggleSavedActivityApi, toggleSavedLodging as toggleSavedLodgingApi } from "@/lib/api-client";
import type { TripActivity, Trip, TripLodging, User } from "@/lib/api-types";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/components/ui/use-mobile";
import { useTripEngagement } from "@/hooks/use-trip-engagement";
import { useMapViewportTrips } from "@/hooks/use-map-viewport-trips";
import type { MapBounds, SharedPlanCollection } from "@/lib/api-client";
import { ALL_PLANS_COLLECTION_SCOPE, deriveSelectedLocationContext, deriveTripMapPanels, useTripMapStore } from "@/stores/trip-map-store";
import { useAuthStore } from "@/stores/auth-store";
import { useFriendsStore } from "@/stores/friends-store";
import { buildSearchResults, getFriendIds, MAX_COST, useTripSearchStore } from "@/stores/trip-search-store";

const MapView = dynamic(() => import("@/components/map-view"), {
    ssr: false,
    loading: () => (
            <div className="flex h-full w-full items-center justify-center bg-background">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent shadow-md shadow-primary/20" />
            </div>
    ),
});

interface ProfileState {
    profile: User;
    expandFrom: "top-right" | "left";
    canManageTrips: boolean;
    canEditProfile: boolean;
}

type SignupPromptIntent = "add-trip" | "friends" | "plans" | "profile" | "save-to-plans" | "comment" | "like";

const SIGNUP_PROMPT_COPY: Record<SignupPromptIntent, { title: string; description: string }> = {
    "add-trip": {
        title: "Create an account to add trips",
        description: "Sign up or sign in to add trips and pop-up events to the map.",
    },
    friends: {
        title: "Create an account to use friends",
        description: "Sign up or sign in to invite friends and manage friend requests.",
    },
    plans: {
        title: "Create an account to open plans",
        description: "Sign up or sign in to save places and access your plans panel.",
    },
    profile: {
        title: "Create an account to view profiles",
        description: "Sign up or sign in to open traveler profiles and your account settings.",
    },
    "save-to-plans": {
        title: "Create an account to save to plans",
        description: "Sign up or sign in to save activities and stays for later.",
    },
    comment: {
        title: "Create an account to comment",
        description: "Sign up or sign in to join the conversation on this trip.",
    },
    like: {
        title: "Create an account to like trips",
        description: "Sign up or sign in to like and support trip ideas from other travelers.",
    },
};

const REVIEW_PANEL_WIDTH = "min(483px, 100vw)";

interface TravelMapProps {
    initialPublicTrips?: Trip[];
    initialDeferredTripIds?: number[];
}

export default function TravelMap({ initialPublicTrips, initialDeferredTripIds }: TravelMapProps) {
    const router = useRouter();
    const pathname = usePathname();
    const userId = useAuthStore((state) => state.user?.user_id ?? null);
    const myProfile = useAuthStore((state) => state.myProfile);
    const refreshMyProfile = useAuthStore((state) => state.refreshMyProfile);

    const trips = useTripMapStore((state) => state.trips);
    const acceptedFriendships = useFriendsStore((s) => s.accepted);
    const friendsLoaded = useFriendsStore((s) => s.loaded);
    const refreshFriends = useFriendsStore((s) => s.refresh);
    const selectedTrip = useTripMapStore((state) => state.selectedTrip);
    const fullScreenTrip = useTripMapStore((state) => state.fullScreenTrip);
    const searchPanelOpen = useTripMapStore((state) => state.searchPanelOpen);
    const plansPanelOpen = useTripMapStore((state) => state.plansPanelOpen);
    const searchQuery = useTripMapStore((state) => state.searchQuery);
    const isLoadingTrips = useTripMapStore((state) => state.isLoadingTrips);
    const isLoadingTripById = useTripMapStore((state) => state.isLoadingTripById);
    const loadTrips = useTripMapStore((state) => state.loadTrips);
    const upsertTrip = useTripMapStore((state) => state.upsertTrip);
    const removeTripById = useTripMapStore((state) => state.removeTripById);
    const setSelectedTrip = useTripMapStore((state) => state.setSelectedTrip);
    const clearSelections = useTripMapStore((state) => state.clearSelections);
    const setSearchQuery = useTripMapStore((state) => state.setSearchQuery);
    const openSearchPanel = useTripMapStore((state) => state.openSearchPanel);
    const closeSearchPanel = useTripMapStore((state) => state.closeSearchPanel);
    const togglePlansPanel = useTripMapStore((state) => state.togglePlansPanel);
    const closePlansPanel = useTripMapStore((state) => state.closePlansPanel);
    const previewTripAtLocation = useTripMapStore((state) => state.previewTripAtLocation);
    const setSavedActivityIds = useTripMapStore((state) => state.setSavedActivityIds);
    const setSavedLodgingIds = useTripMapStore((state) => state.setSavedLodgingIds);
    const setSavedItems = useTripMapStore((state) => state.setSavedItems);
    const setCustomItems = useTripMapStore((state) => state.setCustomItems);
    const setJourneys = useTripMapStore((state) => state.setJourneys);
    const setCollections = useTripMapStore((state) => state.setCollections);
    const setCollectionDetails = useTripMapStore((state) => state.setCollectionDetails);
    const collections = useTripMapStore((state) => state.collections);
    const collectionDetails = useTripMapStore((state) => state.collectionDetails);
    const customItems = useTripMapStore((state) => state.customItems);
    const journeys = useTripMapStore((state) => state.journeys);
    const selectedCollection = useTripMapStore((state) => state.selectedCollection);
    const setSelectedCollection = useTripMapStore((state) => state.setSelectedCollection);
    const toggleSavedActivityId = useTripMapStore((state) => state.toggleSavedActivityId);
    const toggleSavedLodgingId = useTripMapStore((state) => state.toggleSavedLodgingId);
    const removeSavedActivityId = useTripMapStore((state) => state.removeSavedActivityId);
    const removeSavedLodgingId = useTripMapStore((state) => state.removeSavedLodgingId);
    const setIsLoadingTripById = useTripMapStore((state) => state.setIsLoadingTripById);
    const lastViewedPanelType = useTripMapStore((state) => state.lastViewedPanelType);
    const lastViewedTrip = useTripMapStore((state) => state.lastViewedTrip);

    // Frozen panel state: only updates when panels are open, so components stay mounted
    // during the close animation (outer div animates width → 0, content stays visible).
    const [frozenPanels, setFrozenPanels] = useState<{
        showSidebar: boolean;
        showSearchPanel: boolean;
        showPlansPanel: boolean;
        trip: Trip | null;
        searchQuery: string;
    }>({ showSidebar: false, showSearchPanel: false, showPlansPanel: false, trip: null, searchQuery: "" });

    const [expandedImage, setExpandedImage] = useState<{ src: string; alt: string } | null>(null);
    const [mapContextMenu, setMapContextMenu] = useState<{ x: number; y: number; lat: number; lng: number } | null>(null);
    const [plansError, setPlansError] = useState<string | null>(null);
    const mapPanels = useMemo(
        () =>
            deriveTripMapPanels({
                selectedTrip,
                fullScreenTrip,
                searchPanelOpen,
                plansPanelOpen,
            }),
        [selectedTrip, fullScreenTrip, searchPanelOpen, plansPanelOpen],
    );

    const [mobilePlansMap, setMobilePlansMap] = useState(false);
    const [plansMapFocusKey, setPlansMapFocusKey] = useState(0);
    const [sharedCollections, setSharedCollections] = useState<{
        userId: number | null;
        plans: SharedPlanCollection[];
    }>({ userId: null, plans: [] });
    const [sharedPlan, setSharedPlan] = useState<{
        userId: number;
        collection: SharedPlanCollection;
        plans: Awaited<ReturnType<typeof getSavedPlans>>;
    } | null>(null);
    const sharedPlanRequest = useRef(0);
    const activeSharedPlan = mapPanels.showPlansPanel && sharedPlan?.userId === userId ? sharedPlan : null;
    const sharedId = activeSharedPlan?.collection.collection_id;
    const [pendingMapBounds, setPendingMapBounds] = useState<MapBounds | null>(null);
    const hasLoadedInitialViewportRef = useRef(false);
    const { loadBounds, isRefreshing: isRefreshingViewport, error: viewportError } = useMapViewportTrips();

    const [profileState, setProfileState] = useState<ProfileState | null>(null);
    const [friendsOpen, setFriendsOpen] = useState(false);
    const [signupPromptIntent, setSignupPromptIntent] = useState<SignupPromptIntent | null>(null);
    const ownerFilter = useTripSearchStore((state) => state.ownerFilter);
    const setOwnerFilter = useTripSearchStore((state) => state.setOwnerFilter);
    const tripTypeFilter = useTripSearchStore((state) => state.tripTypeFilter);
    const selectedTags = useTripSearchStore((state) => state.selectedTags);
    const maxCost = useTripSearchStore((state) => state.maxCost);
    const dateFrom = useTripSearchStore((state) => state.dateFrom);
    const dateTo = useTripSearchStore((state) => state.dateTo);
    const clearFilters = useTripSearchStore((state) => state.clearFilters);
    const [deletingTripId, setDeletingTripId] = useState<number | null>(null);
    const [profileCacheByUser, setProfileCacheByUser] = useState<Record<number, User>>({});
    const [notifiedTripIds, setNotifiedTripIds] = useState<Set<number>>(new Set());
    const activeTripRequestIdRef = useRef(0);
    const profileOpenRequestIdRef = useRef(0);

    const closeProfileModal = useCallback(() => {
        // Invalidate in-flight profile requests so late responses cannot reopen the modal.
        profileOpenRequestIdRef.current += 1;
        setProfileState(null);
    }, []);

    const openSignupPrompt = useCallback((intent: SignupPromptIntent) => {
        setSignupPromptIntent(intent);
    }, []);

    const applySavedPlans = useCallback((plans: Awaited<ReturnType<typeof getSavedPlans>>) => {
        setSavedActivityIds(plans.saved_activity_ids);
        setSavedLodgingIds(plans.saved_lodging_ids);
        setSavedItems(plans.saved_items ?? []);
        setCustomItems(plans.custom_items ?? []);
        setJourneys(plans.journeys ?? []);
        setCollections(plans.collections ?? []);
        setCollectionDetails(plans.collection_details ?? []);
        if (plans.shared_collections) setSharedCollections({ userId, plans: plans.shared_collections });
    }, [setSavedActivityIds, setSavedLodgingIds, setSavedItems, setCustomItems, setJourneys, setCollections, setCollectionDetails, userId]);

    useEffect(() => {
        if (mapPanels.showPlansPanel) return;
        setMobilePlansMap(false);
        sharedPlanRequest.current += 1;
        setSharedPlan(null);
    }, [mapPanels.showPlansPanel]);

    async function openSharedPlan(collection: SharedPlanCollection) {
        if (userId === null) return;
        const requestId = ++sharedPlanRequest.current;
        setPlansError(null);
        try {
            const plans = await getSavedPlans(collection.collection_id);
            if (sharedPlanRequest.current !== requestId) return;
            setSharedPlan({ userId, collection, plans });
            setPlansMapFocusKey((key) => key + 1);
        } catch {
            if (sharedPlanRequest.current === requestId) setPlansError("Could not open this shared plan. Check that you still have access.");
        }
    }

    function closeSharedPlan() {
        sharedPlanRequest.current += 1;
        setSharedPlan(null);
        setPlansError(null);
        setSelectedCollection(ALL_PLANS_COLLECTION_SCOPE);
    }

    function updateSharedPlan(operation: () => ReturnType<typeof getSavedPlans>) {
        setPlansError(null);
        void operation().then((plans) => {
            setSharedPlan((current) => current && current.userId === userId && current.collection.collection_id === sharedId
                ? { ...current, plans }
                : current);
        }).catch(() => {
            setPlansError("Could not update this shared plan. Check that you still have access.");
        });
    }

    const withPlans = useCallback(
        (op: () => Promise<Awaited<ReturnType<typeof getSavedPlans>>>) => {
            void op()
                .then(applySavedPlans)
                .catch(() => {
                    setPlansError("Could not update plans right now. Please try again.");
                    window.setTimeout(() => setPlansError(null), 4000);
                });
        },
        [applySavedPlans],
    );

    const editCurrentPlan = activeSharedPlan ? updateSharedPlan : withPlans;

    const requirePlansAuth = useCallback(
        (action: () => void) => {
            if (userId === null) {
                openSignupPrompt("save-to-plans");
                return;
            }

            action();
        },
        [openSignupPrompt, userId],
    );

    const tripLookup = useMemo(() => {
        return new Map(trips.map((trip) => [trip.trip_id, trip]));
    }, [trips]);

    const getSavedActivities = useTripMapStore((state) => state.getSavedActivities);
    const savedActivities = activeSharedPlan
        ? (activeSharedPlan.plans.shared_activity_stops ?? []).map((activity) => ({
            activity,
            tripId: activity.trip_id,
            tripTitle: activity.trip_title ?? "Trip",
            tripThumbnail: activity.trip_thumbnail ?? "",
            collectionName: activeSharedPlan.collection.name,
        }))
        : getSavedActivities();

    const getSavedLodgings = useTripMapStore((state) => state.getSavedLodgings);
    const savedLodgings = activeSharedPlan
        ? (activeSharedPlan.plans.shared_lodging_stops ?? []).map((lodging) => ({
            lodging,
            tripId: lodging.trip_id,
            tripTitle: lodging.trip_title ?? "Trip",
            tripThumbnail: lodging.trip_thumbnail ?? "",
            collectionName: activeSharedPlan.collection.name,
        }))
        : getSavedLodgings();

    const visibleCustomItems = useMemo(() => activeSharedPlan ? activeSharedPlan.plans.custom_items ?? [] : customItems, [activeSharedPlan, customItems]);
    const visibleJourneys = useMemo(() => activeSharedPlan ? activeSharedPlan.plans.journeys ?? [] : journeys, [activeSharedPlan, journeys]);
    const mapCollection = activeSharedPlan?.collection.name ?? selectedCollection;

    const collectionActivities = useMemo(() => {
        if (mapCollection === null) return [];
        const showAllPlans = mapCollection === ALL_PLANS_COLLECTION_SCOPE;
        const saved = savedActivities
            .filter((a) => showAllPlans || (a.collectionName ?? "") === mapCollection)
            .map((a) => a.activity);
        const custom = visibleCustomItems
            .filter(
                (c) =>
                    (showAllPlans || (c.collection_name ?? "") === mapCollection) &&
                    (c.item_type ?? "activity") !== "lodging" &&
                    c.latitude != null &&
                    c.longitude != null,
            )
            .map((c) => ({
                activity_id: -c.custom_item_id,
                trip_id: 0,
                address: c.address,
                thumbnail_url: c.thumbnail_url ?? null,
                title: c.title,
                location: null,
                description: c.description || c.notes,
                link_url: c.link_url,
                latitude: c.latitude,
                longitude: c.longitude,
                cost: null,
            }));
        return [...custom, ...saved] as TripActivity[];
    }, [mapCollection, savedActivities, visibleCustomItems]);

    const collectionLodgings = useMemo(() => {
        if (mapCollection === null) return [];
        const showAllPlans = mapCollection === ALL_PLANS_COLLECTION_SCOPE;
        const saved = savedLodgings
            .filter((l) => showAllPlans || (l.collectionName ?? "") === mapCollection)
            .map((l) => l.lodging);
        const custom = visibleCustomItems
            .filter(
                (c) =>
                    (showAllPlans || (c.collection_name ?? "") === mapCollection) &&
                    c.item_type === "lodging" &&
                    c.latitude != null &&
                    c.longitude != null,
            )
            .map((c) => ({
                lodge_id: -c.custom_item_id,
                trip_id: 0,
                address: c.address,
                thumbnail_url: c.thumbnail_url ?? null,
                title: c.title,
                description: c.description || c.notes,
                link_url: c.link_url,
                latitude: c.latitude,
                longitude: c.longitude,
                cost: null,
            }));
        return [...custom, ...saved] as TripLodging[];
    }, [mapCollection, savedLodgings, visibleCustomItems]);

    const collectionJourneys = useMemo(() => {
        if (mapCollection === null) return [];
        const showAllPlans = mapCollection === ALL_PLANS_COLLECTION_SCOPE;
        return visibleJourneys.filter(
            (journey) => showAllPlans || (journey.collection_name ?? "") === mapCollection,
        );
    }, [mapCollection, visibleJourneys]);

    const selectedLocationContext = useMemo(
        () => deriveSelectedLocationContext(trips, selectedTrip),
        [trips, selectedTrip],
    );

    const isMobile = useIsMobile();
    const isMobileTripView = isMobile && mapPanels.showSidebar;

    // Keep frozen snapshot current while panels are open; stays stale while closing
    // so components remain mounted throughout the width-to-0 CSS transition.
    useEffect(() => {
        if (!mapPanels.showAnyLeftSidebar) return;
        setFrozenPanels({
            showSidebar: mapPanels.showSidebar,
            showSearchPanel: mapPanels.showSearchPanel,
            showPlansPanel: mapPanels.showPlansPanel,
            trip: selectedTrip,
            searchQuery,
        });
    }, [mapPanels.showSidebar, mapPanels.showSearchPanel, mapPanels.showPlansPanel, mapPanels.showAnyLeftSidebar, selectedTrip, searchQuery]);

    const handleIndicatorMouseEnter = useCallback(() => {
        if (mapPanels.showAnyLeftSidebar) return;

        if (lastViewedPanelType === "plans") {
            if (!plansPanelOpen) togglePlansPanel();
        } else if (lastViewedPanelType === "trip" && lastViewedTrip) {
            setSelectedTrip(lastViewedTrip);
        } else {
            if (!searchPanelOpen) openSearchPanel();
        }
    }, [mapPanels.showAnyLeftSidebar, lastViewedPanelType, lastViewedTrip, plansPanelOpen, searchPanelOpen, togglePlansPanel, setSelectedTrip, openSearchPanel]);

    const handleContinueToSignup = useCallback(() => {
        const search = new URLSearchParams(window.location.search);
        const inviteToken = getInviteTokenFromSearch(search) ?? getStoredInviteToken();
        const nextPath = `${window.location.pathname}${window.location.search}`;

        persistInviteToken(inviteToken);
        router.push(
            buildSignupHref({
                nextPath: signupPromptIntent === "add-trip" ? `/trips?returnTo=${encodeURIComponent(nextPath)}` : nextPath,
                inviteToken,
                prompt: signupPromptIntent ?? undefined,
            }),
        );
    }, [router, signupPromptIntent]);

    useEffect(() => {
        const inviteToken = getInviteTokenFromSearch(new URLSearchParams(window.location.search));
        if (inviteToken) {
            persistInviteToken(inviteToken);
        }
    }, []);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const sharedQuery = params.get("q");
        const sharedOwner = params.get("owner");
        if (sharedQuery) setSearchQuery(sharedQuery);
        if (sharedOwner === "all" || sharedOwner === "friends" || sharedOwner === "you") setOwnerFilter(sharedOwner);
        // URL state is intentionally read once; later updates are written below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const timeout = window.setTimeout(() => {
            const url = new URL(window.location.href);
            if (searchQuery.trim()) url.searchParams.set("q", searchQuery.trim());
            else url.searchParams.delete("q");
            if (ownerFilter !== "all") url.searchParams.set("owner", ownerFilter);
            else url.searchParams.delete("owner");
            window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }, 250);
        return () => window.clearTimeout(timeout);
    }, [searchQuery, ownerFilter]);

    const handleViewportChange = useCallback((bounds: MapBounds, initial: boolean) => {
        if (initial && !hasLoadedInitialViewportRef.current) {
            hasLoadedInitialViewportRef.current = true;
            void loadBounds(bounds);
            return;
        }
        setPendingMapBounds(bounds);
    }, [loadBounds]);

    const requireAuth = useCallback(
        (intent: SignupPromptIntent, action: () => void) => {
            if (userId === null) {
                openSignupPrompt(intent);
                return;
            }

            action();
        },
        [openSignupPrompt, userId],
    );

    const handleToggleSavedActivity = useCallback((_tripId: number, activity: TripActivity, collectionName?: string | null) => {
        requirePlansAuth(() => {
            toggleSavedActivityId(activity.activity_id);
            toggleSavedActivityApi(activity.activity_id, collectionName)
                .then(applySavedPlans)
                .catch(() => {
                    toggleSavedActivityId(activity.activity_id);
                    setPlansError("Could not save that right now. Please try again.");
                    window.setTimeout(() => setPlansError(null), 4000);
                });
        });
    }, [applySavedPlans, requirePlansAuth, toggleSavedActivityId]);

    const handleToggleSavedLodging = useCallback((_tripId: number, lodging: TripLodging, collectionName?: string | null) => {
        requirePlansAuth(() => {
            toggleSavedLodgingId(lodging.lodge_id);
            toggleSavedLodgingApi(lodging.lodge_id, collectionName)
                .then(applySavedPlans)
                .catch(() => {
                    toggleSavedLodgingId(lodging.lodge_id);
                    setPlansError("Could not save that right now. Please try again.");
                    window.setTimeout(() => setPlansError(null), 4000);
                });
        });
    }, [applySavedPlans, requirePlansAuth, toggleSavedLodgingId]);

    useEffect(() => {
        void loadTrips(initialPublicTrips, initialDeferredTripIds);
    }, [initialPublicTrips, initialDeferredTripIds, loadTrips]);

    useEffect(() => {
        if (userId === null) return;
        let cancelled = false;

        getSavedPlans()
            .then((plans) => {
                if (!cancelled) applySavedPlans(plans);
            })
            .catch(() => {
                // A failed refresh leaves the current plan list in place.
            });
        return () => { cancelled = true; };
    }, [applySavedPlans, userId, mapPanels.showPlansPanel]);

    useEffect(() => {
        if (userId === null || friendsLoaded) {
            return;
        }

        void refreshFriends().catch(() => {
            // Ignore friendship preload failures; friends modal and retries can recover.
        });
    }, [userId, friendsLoaded, refreshFriends]);

    useEffect(() => {
        if (userId === null || ownerFilter !== "friends") {
            return;
        }

        void refreshFriends().catch(() => {
            // Ignore refresh failures and keep existing friend state.
        });
    }, [userId, ownerFilter, refreshFriends]);

    useEffect(() => {
        if (!myProfile?.user?.user_id) {
            return;
        }

        const cached = toUserProfileFromApi(myProfile);
        setProfileCacheByUser((current) => ({ ...current, [cached.user_id]: cached }));
    }, [myProfile]);

    // ── Notification helpers ─────────────────────────────────────────────────

    const fetchNotifications = useCallback(async () => {
        if (userId === null) return;
        try {
            const { unread_count_by_trip } = await getUnreadCommentCounts();
            const ids = new Set(
                Object.entries(unread_count_by_trip)
                    .filter(([, count]) => count > 0)
                    .map(([id]) => Number(id)),
            );
            setNotifiedTripIds(ids);
        } catch {
            // Ignore notification fetch failures.
        }
    }, [userId]);

    useEffect(() => {
        if (userId === null) {
            setNotifiedTripIds(new Set());
            return;
        }
        void fetchNotifications();
    }, [userId, fetchNotifications]);

    // Clear notification when user views their own trip.
    useEffect(() => {
        if (!selectedTrip || userId === null) return;
        if (selectedTrip.owner_user_id !== userId) return;

        // Use functional update to read current state — avoids stale closure bug.
        setNotifiedTripIds((prev) => {
            if (!prev.has(selectedTrip.trip_id)) return prev;
            const next = new Set(prev);
            next.delete(selectedTrip.trip_id);
            // Fire-and-forget: sync the read marker to the server.
            // Don't refetch afterward — the server mark-read uses a global timestamp
            // that would clear all other trips' local dots incorrectly.
            void markTripCommentsRead().catch(() => undefined);
            return next;
        });
    }, [selectedTrip?.trip_id, userId]);

    // ────────────────────────────────────────────────────────────────────────

    const {
        isCommentSubmitting,
        commentError,
        isLikeSubmitting,
        likeError,
        isTripLiked,
        handleLoadComments,
        handleCreateComment,
        handleToggleTripLike,
    } = useTripEngagement({
        selectedTrip,
        userId,
        tripLookup,
        upsertTrip,
        onRequireCommentAuth: () => openSignupPrompt("comment"),
        onRequireLikeAuth: () => openSignupPrompt("like"),
    });

    const syncTripUrlParam = useCallback((tripId: number | null) => {
        if (typeof window === "undefined") return;
        const url = new URL(window.location.href);
        if (tripId === null) {
            url.searchParams.delete("trip");
        } else {
            url.searchParams.set("trip", String(tripId));
        }
        window.history.replaceState(null, "", url.pathname + (url.searchParams.toString() ? `?${url.searchParams}` : ""));
    }, []);

    const openTripById = useCallback(
        async (tripId: number | null) => {
            const requestId = activeTripRequestIdRef.current + 1;
            activeTripRequestIdRef.current = requestId;

            if (tripId === null) {
                syncTripUrlParam(null);
                clearSelections();
                closePlansPanel();
                setIsLoadingTripById(false);
                return;
            }

            const cached = tripLookup.get(tripId);
            const cachedNeedsChildren = cached && cached.activities.length === 0 && cached.lodgings.length === 0;
            if (cached && !cachedNeedsChildren) {
                syncTripUrlParam(tripId);
                clearSelections();
                setSelectedTrip(cached);
                closeSearchPanel();
                closePlansPanel();
                setIsLoadingTripById(false);
                return;
            }

            // Fetch full trip data (with children) when not cached or cached version lacks children.
            setIsLoadingTripById(true);
            try {
                const trip = await getTripFull(tripId);
                if (!trip) {
                    return;
                }

                upsertTrip(trip);
                if (requestId !== activeTripRequestIdRef.current) {
                    return;
                }

                syncTripUrlParam(tripId);
                clearSelections();
                setSelectedTrip(trip);
                closeSearchPanel();
                closePlansPanel();
            } catch {
                // If trip fetch fails, keep any cached view state.
            } finally {
                if (requestId === activeTripRequestIdRef.current) {
                    setIsLoadingTripById(false);
                }
            }
        },
        [clearSelections, closePlansPanel, setIsLoadingTripById, syncTripUrlParam, tripLookup, upsertTrip, setSelectedTrip, closeSearchPanel],
    );

    // Keep a stable ref so the mount effect below can call openTripById
    // without listing it as a dependency (avoids re-running on every render).
    const openTripByIdRef = useRef(openTripById);
    useEffect(() => {
        openTripByIdRef.current = openTripById;
    }, [openTripById]);

    // On mount, check for a ?trip=<id> deep link. The param stays in the URL so
    // the link remains shareable while the trip is open.
    useEffect(() => {
        const param = new URLSearchParams(window.location.search).get("trip");
        if (!param) return;
        const tripId = Number(param);
        if (!Number.isFinite(tripId) || tripId <= 0) return;
        void openTripByIdRef.current(tripId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);


    const handleShowPreviousTripAtLocation = useCallback(() => {
        if (!selectedLocationContext.hasPrevious) {
            return;
        }

        const previousTrip = selectedLocationContext.trips[selectedLocationContext.selectedIndex - 1];
        if (!previousTrip) {
            return;
        }

        activeTripRequestIdRef.current += 1;
        previewTripAtLocation(previousTrip);
    }, [previewTripAtLocation, selectedLocationContext]);

    const handleShowNextTripAtLocation = useCallback(() => {
        if (!selectedLocationContext.hasNext) {
            return;
        }

        const nextTrip = selectedLocationContext.trips[selectedLocationContext.selectedIndex + 1];
        if (!nextTrip) {
            return;
        }

        activeTripRequestIdRef.current += 1;
        previewTripAtLocation(nextTrip);
    }, [previewTripAtLocation, selectedLocationContext]);

    // TODO: this may break if not all trips are loaded, may need to explicitly get collaborated trips
    const mergeCollaboratorTripsIntoProfile = useCallback(
        (profile: User): User => {
            const existingTrips = profile.trips ?? [];
            const existingTripIds = new Set(existingTrips.map((trip) => trip.trip_id));
            const collaboratorTrips = trips.filter(
                (trip) =>
                    !existingTripIds.has(trip.trip_id) &&
                    trip.collaborators.some((collaborator) => collaborator.user_id === profile.user_id),
            );

            if (collaboratorTrips.length === 0) {
                return profile;
            }

            return {
                ...profile,
                trips: [...existingTrips, ...collaboratorTrips].sort((left, right) => right.trip_id - left.trip_id),
            };
        },
        [trips],
    );

    const openProfile = useCallback(
        async (targetUserId: number, expandFrom: "top-right" | "left") => {
            const requestId = profileOpenRequestIdRef.current + 1;
            profileOpenRequestIdRef.current = requestId;
            const canManageTrips = userId !== null && targetUserId === userId;
            const canEditProfile = userId !== null && targetUserId === userId;

            if (userId !== null && targetUserId === userId && myProfile) {
                setProfileState({
                    profile: mergeCollaboratorTripsIntoProfile(toUserProfileFromApi(myProfile)),
                    expandFrom,
                    canManageTrips,
                    canEditProfile,
                });
            }

            const cachedProfile = profileCacheByUser[targetUserId];
            if (cachedProfile) {
                setProfileState({
                    profile: mergeCollaboratorTripsIntoProfile(cachedProfile),
                    expandFrom,
                    canManageTrips,
                    canEditProfile,
                });
            }

            try {
                if (userId !== null && targetUserId === userId) {
                    const refreshedOwnProfile = await refreshMyProfile(targetUserId);
                    if (profileOpenRequestIdRef.current !== requestId) {
                        return;
                    }
                    if (!refreshedOwnProfile) {
                        return;
                    }

                    const mappedOwnProfile = mergeCollaboratorTripsIntoProfile(toUserProfileFromApi(refreshedOwnProfile));
                    setProfileCacheByUser((current) => ({ ...current, [mappedOwnProfile.user_id]: mappedOwnProfile }));
                    setProfileState({
                        profile: mappedOwnProfile,
                        expandFrom,
                        canManageTrips,
                        canEditProfile,
                    });
                    return;
                }

                const profileResponse = await getUserProfile(targetUserId);
                if (profileOpenRequestIdRef.current !== requestId) {
                    return;
                }
                const mappedProfile = mergeCollaboratorTripsIntoProfile(toUserProfileFromApi(profileResponse));

                setProfileCacheByUser((current) => ({ ...current, [mappedProfile.user_id]: mappedProfile }));
                setProfileState({
                    profile: mappedProfile,
                    expandFrom,
                    canManageTrips,
                    canEditProfile,
                });
            } catch {
                // Ignore profile lookup failures for now.
            }
        },
        [mergeCollaboratorTripsIntoProfile, myProfile, profileCacheByUser, refreshMyProfile, userId],
    );

    const handleDeleteTrip = useCallback(
        async (tripId: number) => {
            if (userId === null) {
                return;
            }

            setDeletingTripId(tripId);
            try {
                await deleteTrip(tripId);

                removeTripById(tripId);

                setProfileState((current) => {
                    if (!current || current.profile.user_id !== userId) {
                        return current;
                    }

                    return {
                        ...current,
                        profile: {
                            ...current.profile,
                            trips: (current.profile.trips ?? []).filter((trip) => trip.trip_id !== tripId),
                        },
                    };
                });

                const refreshedOwnProfile = await refreshMyProfile(userId);
                if (refreshedOwnProfile) {
                    const mappedOwnProfile = toUserProfileFromApi(refreshedOwnProfile);
                    setProfileCacheByUser((current) => ({ ...current, [mappedOwnProfile.user_id]: mappedOwnProfile }));
                    setProfileState((current) => {
                        if (!current || current.profile.user_id !== mappedOwnProfile.user_id) {
                            return current;
                        }

                        return {
                            ...current,
                            profile: mappedOwnProfile,
                        };
                    });
                }
            } catch {
                // Ignore delete failures for now.
            } finally {
                setDeletingTripId(null);
            }
        },
        [refreshMyProfile, removeTripById, userId],
    );

    const topLeftControlsWidthClass = "w-[min(506px,calc(100vw-2rem))]";

    const friendIds = useMemo(() => getFriendIds(acceptedFriendships, userId), [acceptedFriendships, userId]);

    const filteredTrips = useMemo(() => {
        const results = buildSearchResults({
            trips,
            query: searchQuery,
            ownerFilter,
            currentUserId: userId,
            friendIds,
            selectedTags,
            maxCost,
            tripTypeFilter,
            dateFrom,
            dateTo,
        });

        const visibleTripIds = new Set(results.map((result) => result.trip.trip_id));
        return trips.filter((trip) => visibleTripIds.has(trip.trip_id));
    }, [trips, searchQuery, ownerFilter, userId, friendIds, selectedTags, maxCost, tripTypeFilter, dateFrom, dateTo]);

    const hasActiveSearchFilters =
        searchQuery.trim().length > 0 ||
        ownerFilter !== "all" ||
        selectedTags.length > 0 ||
        maxCost < MAX_COST ||
        tripTypeFilter.length > 0 ||
        Boolean(dateFrom || dateTo);

    const tripSidebarPanel = (frozenPanels.showSidebar && frozenPanels.trip) ? (
        <SidebarPanel
            review={frozenPanels.trip}
            collections={collections}
            onClose={() => void openTripById(null)}
            onOpenAuthorProfile={(profileUserId) => {
                requireAuth("profile", () => {
                    void openProfile(profileUserId, "left");
                });
            }}
            onExpandImage={setExpandedImage}
            onToggleSavedActivity={handleToggleSavedActivity}
            onToggleSavedLodging={handleToggleSavedLodging}
            onEditTrip={
                (
                    frozenPanels.trip.owner_user_id === userId ||
                    frozenPanels.trip.collaborators.some((collaborator) => collaborator.user_id === userId)
                )
                    ? () => {
                          const base = `/trips?edit=${frozenPanels.trip!.trip_id}&returnTo=${encodeURIComponent(pathname || "/")}`;
                          router.push(base);
                      }
                    : undefined
            }
            locationTripCount={selectedLocationContext.trips.length}
            locationTripPosition={selectedLocationContext.selectedIndex >= 0 ? selectedLocationContext.selectedIndex + 1 : 1}
            onShowPreviousTripAtLocation={handleShowPreviousTripAtLocation}
            onShowNextTripAtLocation={handleShowNextTripAtLocation}
            canShowPreviousTripAtLocation={selectedLocationContext.hasPrevious}
            canShowNextTripAtLocation={selectedLocationContext.hasNext}
            comments={frozenPanels.trip.comments ?? []}
            isLiked={isTripLiked(frozenPanels.trip.trip_id)}
            isLikeSubmitting={isLikeSubmitting}
            likeError={likeError}
            onToggleLike={() => {
                void handleToggleTripLike();
            }}
            isAuthenticated={userId !== null}
            isCommentSubmitting={isCommentSubmitting}
            commentError={commentError}
            onCommentSubmit={handleCreateComment}
            onLoadComments={() => {
                void handleLoadComments();
            }}
            onRequireSignInToComment={() => {
                openSignupPrompt("comment");
            }}
            mobileSheetMode={isMobileTripView}
        />
    ) : null;

    return (
        <div className="relative h-screen w-screen overflow-hidden">
            {mapPanels.showTopLeftControls && (
                <>
                    <div className={`absolute left-4 top-3 z-[1000] hidden md:block ${topLeftControlsWidthClass}`}>
                        <div className="flex items-center gap-2">
                            <div data-spotlight="explore" className="app-control flex h-12 flex-1 items-center gap-2 rounded-full px-5 focus-within:border-primary/30 focus-within:ring-2 focus-within:ring-primary/20">
                                <Search className="h-5 w-5 flex-shrink-0 text-muted-foreground" />

                                <input
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    onFocus={openSearchPanel}
                                    placeholder="Search trips, places, or keywords"
                                    className="h-full w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
                                    aria-label="Search trips"
                                />
                            </div>
                            {hasActiveSearchFilters && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        clearFilters();
                                        setOwnerFilter("all");
                                        setSearchQuery("");
                                    }}
                                    className="app-control flex h-12 items-center justify-center rounded-full px-4 text-sm font-medium"
                                >
                                    Clear filters
                                </button>
                            )}
                            <button
                                data-spotlight="plans"
                                type="button"
                                onClick={() => requireAuth("plans", togglePlansPanel)}
                                className={cn(
                                    "app-control flex h-12 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium",
                                    mapPanels.showPlansPanel
                                        ? "border-coral/40 bg-coral/10 text-coral hover:bg-coral/15"
                                        : "border-border text-foreground hover:bg-secondary/60",
                                )}
                                aria-label="Open plans"
                                title="Plans"
                            >
                                <Notebook className="h-5 w-5" />
                                <span className="hidden md:inline">Plans</span>
                            </button>
                        </div>
                    </div>
                    <div className="hidden">
                        <button
                            type="button"
                            onClick={openSearchPanel}
                            className="app-control flex h-11 w-11 items-center justify-center rounded-full"
                            aria-label="Open search"
                        >
                            <Search className="h-5 w-5 text-foreground" />
                        </button>
                        {hasActiveSearchFilters && (
                            <button
                                type="button"
                                onClick={() => {
                                    clearFilters();
                                    setOwnerFilter("all");
                                    setSearchQuery("");
                                }}
                                className="app-control flex h-11 items-center justify-center rounded-full px-3 text-sm font-medium"
                            >
                                Clear
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => requireAuth("plans", togglePlansPanel)}
                                className={cn(
                                    "app-control flex h-11 w-11 items-center justify-center rounded-full",
                                    mapPanels.showPlansPanel
                                        ? "border-coral/40 bg-coral/10 text-coral hover:bg-coral/15"
                                        : "border-border text-foreground hover:bg-secondary/60",
                                )}
                            aria-label="Open plans"
                            title="Plans"
                        >
                            <Notebook className="h-5 w-5" />
                        </button>
                    </div>
                </>
            )}

            <div className={`absolute right-4 top-4 z-[1000] hidden items-center gap-2 sm:flex ${mapPanels.showAnyLeftSidebar ? "sm:hidden" : ""}`}>
                <div className="app-control hidden h-11 items-center gap-2 rounded-full px-4 sm:flex w-fit">
                    <MapPin className="h-5 w-5 text-primary" />
                    <BrandNameButton
                        className="text-lg text-foreground"
                        popupClassName="w-56"
                    />
                </div>
                <div className="flex items-center gap-2">
                    <button
                        data-spotlight="friends"
                        type="button"
                        aria-label="Open friends"
                        onClick={() => requireAuth("friends", () => setFriendsOpen(true))}
                        className="app-control flex h-11 w-11 items-center justify-center rounded-full"
                    >
                        <Users className="h-6 w-6 text-foreground" />
                    </button>

                    <button
                        data-spotlight="profile"
                        onClick={() => {
                            requireAuth("profile", () => {
                                if (userId === null) {
                                    return;
                                }

                                void openProfile(userId, "top-right");
                            });
                        }}
                        className="app-control relative flex h-11 w-11 items-center justify-center rounded-full"
                        aria-label="Open profile"
                    >
                        <CircleUser className="h-6 w-6 text-foreground" />
                        {notifiedTripIds.size > 0 && (
                            <span className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-coral border-2 border-card" />
                        )}
                    </button>
                </div>
            </div>

            {/* Panel indicator bar — shown when no panel is open, hover to quick-open */}
            <div
                className={cn(
                    "absolute left-0 top-1/2 z-[999] hidden h-[50vh] w-14 -translate-y-1/2 cursor-pointer items-center justify-start sm:flex",
                    "transition-opacity duration-300",
                    mapPanels.showAnyLeftSidebar || mapPanels.showFullScreen ? "pointer-events-none opacity-0" : "opacity-100",
                )}
                onMouseEnter={handleIndicatorMouseEnter}
            >
                <div className="ml-2.5 h-[50vh] w-1.5 rounded-full bg-foreground/30" />
            </div>

            <div className="flex h-full w-full">
                {!isMobileTripView && (
                <div
                    className={cn("h-full flex-shrink-0 overflow-hidden transition-[width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]",
                        mapPanels.showPlansPanel && "max-md:absolute max-md:inset-x-0 max-md:z-[1100]",
                        mapPanels.showPlansPanel && mobilePlansMap && "max-md:hidden",
                    )}
                    style={{
                        width:
                                mapPanels.showSidebar || mapPanels.showSearchPanel || mapPanels.showPlansPanel ? REVIEW_PANEL_WIDTH : 0,
                    }}
                >
                    <div className="h-full" style={{ minWidth: REVIEW_PANEL_WIDTH }}>
                        {tripSidebarPanel}
                    {frozenPanels.showSearchPanel && (
                        <SearchSidebarPanel
                            query={frozenPanels.searchQuery}
                            trips={trips}
                            ownerFilter={ownerFilter}
                            currentUserId={userId}
                            friendIds={friendIds}
                            onQueryChange={setSearchQuery}
                            autoFocus
                            onClose={() => {
                                closeSearchPanel();
                            }}
                            onSelectTrip={(tripId) => {
                                closeSearchPanel();
                                void openTripById(tripId);
                            }}
                        />
                    )}
                    {frozenPanels.showPlansPanel && (
                        <PlansSidebarPanel
                            key={sharedId ?? "personal"}
                            error={plansError}
                            sharedPlan={activeSharedPlan?.collection}
                            sharedCollections={sharedCollections.userId === userId ? sharedCollections.plans : []}
                            onOpenSharedPlan={(plan) => void openSharedPlan(plan)}
                            onCloseSharedPlan={closeSharedPlan}
                            onLeaveSharedPlan={(plan) => withPlans(async () => {
                                const plans = await leaveSharedPlan(plan.collection_id);
                                closeSharedPlan();
                                return plans;
                            })}
                            savedActivities={savedActivities}
                            savedLodgings={savedLodgings}
                            customItems={visibleCustomItems}
                            journeys={visibleJourneys}
                            collections={activeSharedPlan?.plans.collections ?? collections}
                            collectionDetails={activeSharedPlan?.plans.collection_details ?? collectionDetails}
                            onShowMap={() => {
                                setMobilePlansMap(true);
                                setPlansMapFocusKey((key) => key + 1);
                            }}
                            onSelectCollection={(scope) => {
                                setSelectedCollection(scope);
                                setPlansMapFocusKey((key) => key + 1);
                            }}
                            onClose={() => {
                                closeSharedPlan();
                                closePlansPanel();
                            }}
                            onOpenTrip={(tripId) => {
                                closeSharedPlan();
                                closePlansPanel();
                                void openTripById(tripId);
                            }}
                            onAddCustomItem={(payload) =>
                                editCurrentPlan(() => addCustomPlanItem(payload, sharedId))
                            }
                            onUpdateCustomItem={(itemId, patch) =>
                                editCurrentPlan(() => updateCustomPlanItem(itemId, patch, sharedId))
                            }
                            onDeleteCustomItem={(itemId) =>
                                editCurrentPlan(() => deleteCustomPlanItem(itemId, sharedId))
                            }
                            onMoveCustomItem={(itemId, collectionName) =>
                                withPlans(() => moveCustomPlanItemToCollection(itemId, collectionName))
                            }
                            onAddJourney={(payload) =>
                                editCurrentPlan(() => addPlanJourney(payload, sharedId))
                            }
                            onUpdateJourney={(journeyId, patch) =>
                                editCurrentPlan(() => updatePlanJourney(journeyId, patch, sharedId))
                            }
                            onDeleteJourney={(journeyId) =>
                                editCurrentPlan(() => deletePlanJourney(journeyId, sharedId))
                            }
                            onUpdateCollectionDates={(name, startDate, endDate) =>
                                editCurrentPlan(() => updatePlanCollectionDates(name, startDate, endDate, sharedId))
                            }
                            onToggleSavedActivity={(activityId) => {
                                if (activeSharedPlan) {
                                    updateSharedPlan(() => toggleSavedActivityApi(activityId, activeSharedPlan.collection.name, sharedId));
                                    return;
                                }
                                requirePlansAuth(() => {
                                    removeSavedActivityId(activityId);
                                    toggleSavedActivityApi(activityId)
                                        .then(applySavedPlans)
                                        .catch(() => {
                                            toggleSavedActivityId(activityId);
                                            setPlansError("Could not update plans right now. Please try again.");
                                            window.setTimeout(() => setPlansError(null), 4000);
                                        });
                                });
                            }}
                            onToggleSavedLodging={(lodgingId) => {
                                if (activeSharedPlan) {
                                    updateSharedPlan(() => toggleSavedLodgingApi(lodgingId, activeSharedPlan.collection.name, sharedId));
                                    return;
                                }
                                requirePlansAuth(() => {
                                    removeSavedLodgingId(lodgingId);
                                    toggleSavedLodgingApi(lodgingId)
                                        .then(applySavedPlans)
                                        .catch(() => {
                                            toggleSavedLodgingId(lodgingId);
                                            setPlansError("Could not update plans right now. Please try again.");
                                            window.setTimeout(() => setPlansError(null), 4000);
                                        });
                                });
                            }}
                            onCreateCollection={(name) => withPlans(() => createPlanCollection(name))}
                            onDeleteCollection={(name) => withPlans(() => deletePlanCollection(name))}
                            onMoveActivity={(activityId, collectionName) =>
                                withPlans(() => moveActivityToCollection(activityId, collectionName))
                            }
                            onMoveLodging={(lodgingId, collectionName) =>
                                withPlans(() => moveLodgingToCollection(lodgingId, collectionName))
                            }
                        />
                    )}
                    </div>
                </div>
                )}

                <div
                    data-spotlight="map"
                    className={cn(
                        "relative h-full min-w-0 flex-1"
                    )}
                >
                    <MapView
                        visibleTrips={mapPanels.showPlansPanel ? [] : filteredTrips}
                        collectionActivities={collectionActivities}
                        collectionLodgings={collectionLodgings}
                        collectionJourneys={collectionJourneys}
                        collectionFocusKey={plansMapFocusKey}
                        onSelectTripById={(tripId) => {
                            void openTripById(tripId);
                        }}
                        onRightClick={userId !== null ? (lat, lng, x, y) => {
                            setMapContextMenu({ lat, lng, x, y });
                        } : undefined}
                        onViewportChange={handleViewportChange}
                    />
                    {mapPanels.showPlansPanel && mobilePlansMap && (
                        <button type="button" className="app-control absolute bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.5rem)] left-1/2 z-[1000] min-h-11 -translate-x-1/2 rounded-full px-5 text-sm font-semibold md:hidden" onClick={() => setMobilePlansMap(false)}>
                            List view
                        </button>
                    )}
                    {pendingMapBounds && !mapPanels.showAnyLeftSidebar && (
                        <button
                            type="button"
                            onClick={() => {
                                const bounds = pendingMapBounds;
                                setPendingMapBounds(null);
                                void loadBounds(bounds);
                            }}
                            disabled={isRefreshingViewport}
                            className="app-control absolute left-1/2 top-4 z-[1000] flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold"
                        >
                            <RefreshCw className={cn("h-4 w-4 text-primary", isRefreshingViewport && "animate-spin")} />
                            Search this area
                        </button>
                    )}
                    {/* Floating owner filter control (bottom-center) */}
                    <div data-spotlight="owner-filter" className={`absolute bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.5rem)] left-1/2 z-[1000] flex -translate-x-1/2 transition-opacity duration-200 md:bottom-6 ${mapPanels.showSearchPanel ? "opacity-0 pointer-events-none" : "opacity-100"} ${mapPanels.showPlansPanel ? "max-md:pointer-events-none max-md:opacity-0" : ""}`}>
                        <div className="shadow-md backdrop-blur-sm rounded-full">
                            <OwnerFilterSlider value={ownerFilter} onChange={setOwnerFilter} />
                        </div>
                    </div>
                    {expandedImage && (
                        <div
                            className="absolute inset-0 z-[2000] flex items-center justify-center bg-black/60 p-10 backdrop-blur-sm"
                            onClick={() => setExpandedImage(null)}
                        >
                            <div
                                className="relative flex max-h-full max-w-full flex-col overflow-hidden rounded-xl border border-white/15 bg-zinc-950 shadow-2xl"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <button
                                    type="button"
                                    onClick={() => setExpandedImage(null)}
                                    className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
                                    aria-label="Close image"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                                <div className="relative h-[60vh] w-[min(700px,80vw)]">
                                    <Image
                                        src={expandedImage.src}
                                        alt={expandedImage.alt}
                                        fill
                                        className="object-contain"
                                        sizes="700px"
                                    />
                                </div>
                                <p className="border-t border-white/15 px-4 py-3 text-sm text-white/85">
                                    {expandedImage.alt}
                                </p>
                            </div>
                        </div>
                    )}
                </div>

                {isMobileTripView && (
                    <section aria-label="Trip details" className="app-surface absolute inset-x-0 bottom-20 z-[1100] max-h-[62vh] overflow-y-auto rounded-t-3xl border-x-0 border-b-0 overscroll-contain md:hidden">
                        <div className="flex justify-center pt-3 pb-1">
                            <div className="h-1 w-10 rounded-full bg-muted-foreground/30" />
                        </div>
                        {tripSidebarPanel}
                    </section>
                )}
            </div>

            {mapContextMenu && (
                <>
                    <div
                        className="fixed inset-0 z-[1500]"
                        onClick={() => setMapContextMenu(null)}
                        onContextMenu={(e) => { e.preventDefault(); setMapContextMenu(null); }}
                    />
                    <div
                        className="app-surface fixed z-[1501] min-w-[220px] overflow-hidden rounded-xl"
                        style={{ left: mapContextMenu.x, top: mapContextMenu.y }}
                    >
                        <button
                            type="button"
                            className="flex w-full items-center gap-2 px-4 py-2.5 text-sm text-foreground transition-colors hover:bg-primary/5"
                            onClick={() => {
                                setMapContextMenu(null);
                                router.push(`/trips?lat=${mapContextMenu.lat}&lng=${mapContextMenu.lng}&returnTo=${encodeURIComponent(pathname || "/")}`);
                            }}
                        >
                            <MapPin className="h-4 w-4 text-primary" />
                            Create trip at this location
                        </button>
                    </div>
                </>
            )}

            {profileState && (
                <UserProfileModal
                    key={`${profileState.profile.user_id}-${profileState.expandFrom}`}
                    profile={profileState.profile}
                    expandFrom={profileState.expandFrom}
                    canManageTrips={profileState.canManageTrips}
                    canEditProfile={profileState.canEditProfile}
                    deletingTripId={deletingTripId}
                    notifiedTripIds={profileState.canEditProfile ? notifiedTripIds : undefined}
                    onDeleteTrip={(tripId) => {
                        void handleDeleteTrip(tripId);
                    }}
                    onSelectTrip={(tripId) => {
                        void openTripById(tripId);
                    }}
                    onAddTrip={() => {
                        requireAuth("add-trip", () => {
                            const returnTo = pathname || "/";
                            router.push(`/trips?returnTo=${encodeURIComponent(returnTo)}`);
                        });
                    }}
                    onEditTrip={(tripId) => {
                        const returnTo = pathname || "/";
                        router.push(`/trips?edit=${tripId}&returnTo=${encodeURIComponent(returnTo)}`);
                    }}
                    onClose={closeProfileModal}
                />
            )}

            {friendsOpen && (
                <FriendsModal
                    onClose={() => setFriendsOpen(false)}
                    onSelectTrip={(tripId) => {
                        void openTripById(tripId);
                    }}
                />
            )}

            <SignupRequiredModal
                open={signupPromptIntent !== null}
                title={signupPromptIntent ? SIGNUP_PROMPT_COPY[signupPromptIntent].title : undefined}
                description={signupPromptIntent ? SIGNUP_PROMPT_COPY[signupPromptIntent].description : undefined}
                onClose={() => setSignupPromptIntent(null)}
                onConfirm={handleContinueToSignup}
            />

            <TripAddMenu
                visible={!isMobile && !mapPanels.showAnyLeftSidebar}
                onAddTrip={() => {
                    requireAuth("add-trip", () => {
                        const returnTo = pathname || "/";
                        router.push(`/trips?returnTo=${encodeURIComponent(returnTo)}`);
                    });
                }}
            />

            {(isLoadingTrips || isLoadingTripById || isRefreshingViewport) && (
                <div className="absolute bottom-24 right-4 z-[1300] md:bottom-4">
                    <StatusToast message={isLoadingTripById ? "Opening trip…" : "Updating map…"} />
                </div>
            )}
            {viewportError && <div className="absolute bottom-24 right-4 z-[1300] md:bottom-4"><StatusToast message={viewportError} tone="error" /></div>}

            {!isLoadingTrips && !mapPanels.showAnyLeftSidebar && filteredTrips.length === 0 && (
                <div className="pointer-events-none absolute left-1/2 top-1/2 z-[900] w-[min(340px,calc(100vw-3rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card/95 p-5 text-center shadow-lg backdrop-blur-sm">
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-primary/15 to-coral/15">
                        <MapPin className="h-6 w-6 text-primary" />
                    </div>
                    {trips.length === 0 ? (
                        <>
                            <p className="text-sm font-semibold text-foreground">The map is empty</p>
                            <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                                Be the first to share an adventure — tap <span className="font-medium text-primary">+</span> to add a trip.
                            </p>
                        </>
                    ) : (
                        <>
                            <p className="text-sm font-semibold text-foreground">No trips match here</p>
                            <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                                Try zooming out or adjusting your search filters.
                            </p>
                        </>
                    )}
                </div>
            )}

            <MobileNavigation
                active={mapPanels.showSearchPanel ? "search" : mapPanels.showPlansPanel ? "plans" : "explore"}
                onExplore={() => { clearSelections(); closeSearchPanel(); closePlansPanel(); }}
                onSearch={openSearchPanel}
                onPlans={() => requireAuth("plans", () => mobilePlansMap && mapPanels.showPlansPanel ? setMobilePlansMap(false) : togglePlansPanel())}
                onAddTrip={() => requireAuth("add-trip", () => router.push(`/trips?returnTo=${encodeURIComponent(pathname || "/")}`))}
                onFriends={() => requireAuth("friends", () => setFriendsOpen(true))}
                onProfile={() => requireAuth("profile", () => { if (userId !== null) void openProfile(userId, "top-right"); })}
            />
        </div>
    );
}
