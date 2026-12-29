"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import { unwrapPoints, viewportBounds } from "@/lib/map-geography";
import "leaflet/dist/leaflet.css";

import { useTripMapStore } from "@/stores/trip-map-store";
import type { TripActivity, TripLodging, Trip } from "@/lib/api-types";
import type { MapBounds, PlanJourney } from "@/lib/api-client";
import { TRAVEL_COLOR, hasRouteCoordinates, journeyModeMeta, journeyTitle } from "@/lib/journeys";
import { createTripIcon, createClusterIcon, createActivityIcon, createLodgingIcon, stopMarkerSize, tripMarkerSize } from "@/components/map-icons";
import { PinLayer, type MapPin } from "@/components/pin-layer";

interface MapViewProps {
    onSelectTripById: (tripId: number | null) => void;
    visibleTrips?: Trip[];
    onRightClick?: (lat: number, lng: number, clientX: number, clientY: number) => void;
    collectionActivities?: TripActivity[];
    collectionLodgings?: TripLodging[];
    collectionJourneys?: PlanJourney[];
    collectionFocusKey?: number;
    /** The open plan item; the map centers here instead of on the whole plan. */
    collectionFocusPoints?: [number, number][] | null;
    openCollectionItemKey?: string | null;
    onOpenCollectionItem?: (key: string, points: [number, number][]) => void;
    /** Where the plan list is hidden behind the map, a pin says what it is. */
    showCollectionPopups?: boolean;
    onViewportChange?: (bounds: MapBounds, initial: boolean) => void;
}

const STORED_MAP_VIEW_KEY = "travel-map:view:v1";
const DETAIL_ZOOM = 15;
const INITIAL_USER_ZOOM = 12;
const CITY_LEVEL_ZOOM = 12;
const TRIP_MAX_ZOOM = 15;

interface StoredMapView {
    lat: number;
    lng: number;
    zoom: number;
}

function hasCoordinates<T extends Pick<TripActivity, "latitude" | "longitude">>(
    value: T,
): value is T & { latitude: number; longitude: number } {
    return typeof value.latitude === "number" && typeof value.longitude === "number";
}

function readStoredMapView(): StoredMapView | null {
    if (typeof window === "undefined") {
        return null;
    }

    const raw = window.sessionStorage.getItem(STORED_MAP_VIEW_KEY);
    if (!raw) {
        return null;
    }

    try {
        const parsed = JSON.parse(raw) as Partial<StoredMapView>;
        const lat = Number(parsed.lat);
        const lng = Number(parsed.lng);
        const zoom = Number(parsed.zoom);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) {
            return null;
        }
        return { lat, lng, zoom };
    } catch {
        return null;
    }
}

function persistMapView(map: L.Map) {
    if (typeof window === "undefined") {
        return;
    }

    const center = map.getCenter();
    const payload: StoredMapView = {
        lat: center.lat,
        lng: center.lng,
        zoom: map.getZoom(),
    };
    window.sessionStorage.setItem(STORED_MAP_VIEW_KEY, JSON.stringify(payload));
}

function getLocationKey(lat: number, lng: number): string {
    return `${lat.toFixed(6)}:${lng.toFixed(6)}`;
}

function getTripTimestamp(dateValue: string | null | undefined): number {
    const timestamp = Date.parse(dateValue ?? "");
    return Number.isNaN(timestamp) ? 0 : timestamp;
}

function getMostRecentTripsByLocation(trips: Trip[]): Trip[] {
    const mostRecentByLocation = new Map<string, Trip>();

    for (const trip of trips) {
        const key = getLocationKey(trip.latitude, trip.longitude);
        const current = mostRecentByLocation.get(key);
        if (!current || getTripTimestamp(trip.date) > getTripTimestamp(current.date)) {
            mostRecentByLocation.set(key, trip);
        }
    }

    return Array.from(mostRecentByLocation.values());
}

function planStopPopup(stop: TripActivity | TripLodging, kind: string): HTMLElement {
    const content = document.createElement("div");
    content.style.overflowWrap = "anywhere";
    const category = document.createElement("small");
    category.textContent = kind;
    const title = document.createElement("strong");
    title.style.display = "block";
    title.textContent = stop.title || kind;
    content.append(category, title);
    for (const detail of [stop.address, stop.description]) {
        if (!detail) continue;
        const paragraph = document.createElement("p");
        paragraph.textContent = detail;
        content.append(paragraph);
    }
    return content;
}

/** The trip that stands for a group: highest priority, then most recent. */
function leadingTrip(trips: Trip[]): Trip {
    return trips.reduce((a, b) => {
        const difference = (b.priority_score ?? -1) - (a.priority_score ?? -1);
        if (difference !== 0) return difference > 0 ? b : a;
        return getTripTimestamp(b.date) > getTripTimestamp(a.date) ? b : a;
    });
}

function getTripPoints(trip: Trip): [number, number][] {
    const points: [number, number][] = [[trip.latitude, trip.longitude]];

    for (const activity of trip.activities) {
        if (hasCoordinates(activity)) {
            points.push([activity.latitude, activity.longitude]);
        }
    }

    for (const lodging of trip.lodgings) {
        if (hasCoordinates(lodging)) {
            points.push([lodging.latitude, lodging.longitude]);
        }
    }

    return points;
}

function focusMapOnTrip(map: L.Map, trip: Trip) {
    const bounds = L.latLngBounds(unwrapPoints(getTripPoints(trip), map.getCenter().lng));
    if (!bounds.isValid()) {
        return;
    }

    map.flyToBounds(bounds, { padding: [120, 100], maxZoom: TRIP_MAX_ZOOM, duration: 1.1 });
}

export default function MapView({
    onSelectTripById,
    visibleTrips,
    onRightClick,
    collectionActivities,
    collectionLodgings,
    collectionJourneys,
    collectionFocusKey,
    collectionFocusPoints,
    openCollectionItemKey = null,
    onOpenCollectionItem,
    showCollectionPopups = false,
    onViewportChange,
}: MapViewProps) {
    const storeTrips = useTripMapStore((state) => state.trips);
    const trips = visibleTrips ?? storeTrips;
    const selectedTrip = useTripMapStore((state) => state.selectedTrip);
    const fullScreenTrip = useTripMapStore((state) => state.fullScreenTrip);
    const selectedActivity = useTripMapStore((state) => state.selectedActivity);
    const selectedLodging = useTripMapStore((state) => state.selectedLodging);
    const setSelectedActivity = useTripMapStore((state) => state.setSelectedActivity);
    const setSelectedLodging = useTripMapStore((state) => state.setSelectedLodging);

    const mapRef = useRef<L.Map | null>(null);
    const mapContainerRef = useRef<HTMLDivElement>(null);
    const onRightClickRef = useRef(onRightClick);
    useEffect(() => { onRightClickRef.current = onRightClick; }, [onRightClick]);
    const onSelectTripByIdRef = useRef(onSelectTripById);
    useEffect(() => { onSelectTripByIdRef.current = onSelectTripById; }, [onSelectTripById]);
    const onViewportChangeRef = useRef(onViewportChange);
    useEffect(() => { onViewportChangeRef.current = onViewportChange; }, [onViewportChange]);
    const pinLayerRef = useRef<PinLayer | null>(null);
    const tripsByPinRef = useRef(new Map<string, Trip>());
    const onOpenCollectionItemRef = useRef(onOpenCollectionItem);
    useEffect(() => { onOpenCollectionItemRef.current = onOpenCollectionItem; }, [onOpenCollectionItem]);
    const collectionRouteLinesRef = useRef<L.Polyline[]>([]);
    const lastCollectionFitKeyRef = useRef<string | null>(null);
    const collectionPointsRef = useRef<[number, number][]>([]);
    const collectionFocusPointsRef = useRef(collectionFocusPoints);
    useEffect(() => { collectionFocusPointsRef.current = collectionFocusPoints; }, [collectionFocusPoints]);
    const lastFocusedLocationKeyRef = useRef<string | null>(null);
    const lastFocusedDetailKeyRef = useRef<string | null>(null);
    const lastFocusedTripCoordsRef = useRef<[number, number] | null>(null);
    const selectedTripRef = useRef<Trip | null>(null);
    const deselectedByZoomRef = useRef(false);
    const fullScreenTripRef = useRef<Trip | null>(null);
    const selectedActivityRef = useRef<TripActivity | null>(null);
    const selectedLodgingRef = useRef<TripLodging | null>(null);
    useEffect(() => {
        selectedTripRef.current = selectedTrip;
    }, [selectedTrip]);

    useEffect(() => {
        fullScreenTripRef.current = fullScreenTrip;
    }, [fullScreenTrip]);

    useEffect(() => {
        selectedActivityRef.current = selectedActivity;
    }, [selectedActivity]);

    useEffect(() => {
        selectedLodgingRef.current = selectedLodging;
    }, [selectedLodging]);

    useEffect(() => {
        if (!mapContainerRef.current || mapRef.current) {
            return;
        }

        const storedMapView = readStoredMapView();

        const map = L.map(mapContainerRef.current, {
            center: storedMapView ? [storedMapView.lat, storedMapView.lng] : [39.5, -98.35],
            zoom: storedMapView ? storedMapView.zoom : 5,
            minZoom: 2,
            worldCopyJump: true,
            zoomControl: false,
            attributionControl: false,
            zoomAnimationThreshold: 3,
            wheelDebounceTime: 50,
            wheelPxPerZoomLevel: 90,
        });

        L.tileLayer(`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${process.env.NEXT_PUBLIC_CARTO_API_KEY ?? ""}`, {
            maxZoom: 19,
            minZoom: 2,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/">CARTO</a>',
            updateWhenIdle: true,
            keepBuffer: 3,
        }).addTo(map);

        L.control.zoom({ position: "bottomright" }).addTo(map);

        // Locate / "home" button — positioned below the zoom control
        const locateControl = new L.Control({ position: "bottomright" });
        locateControl.onAdd = () => {
            const container = L.DomUtil.create("div", "leaflet-bar leaflet-control");
            const btn = L.DomUtil.create("a", "", container);
            btn.href = "#";
            btn.title = "Go to my location";
            btn.setAttribute("role", "button");
            btn.style.cssText =
                "display:flex!important;align-items:center;justify-content:center;width:30px!important;height:30px!important;line-height:30px;";
            btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/></svg>`;
            L.DomEvent.on(btn, "click", (e) => {
                L.DomEvent.preventDefault(e);
                if (!navigator.geolocation) return;
                navigator.geolocation.getCurrentPosition((pos) => {
                    map.flyTo([pos.coords.latitude, pos.coords.longitude], INITIAL_USER_ZOOM, {
                        duration: 1.2,
                    });
                });
            });
            L.DomEvent.disableClickPropagation(container);
            return container;
        };
        locateControl.addTo(map);

        mapRef.current = map;
        pinLayerRef.current = new PinLayer(map, (ids) => {
            const grouped = ids.flatMap((id) => tripsByPinRef.current.get(id) ?? []);
            return createClusterIcon(leadingTrip(grouped), grouped.length);
        });
        let isInitialViewport = true;
        const emitViewport = () => {
            persistMapView(map);
            const bounds = map.getBounds();
            onViewportChangeRef.current?.(viewportBounds(
                bounds.getSouth(), bounds.getNorth(), bounds.getWest(), bounds.getEast(),
            ), isInitialViewport);
            isInitialViewport = false;
        };
        const alignRoutes = () => {
            const reference = map.getCenter().lng;
            for (const line of collectionRouteLinesRef.current) {
                const points = (line.getLatLngs() as L.LatLng[]).map((p): [number, number] => [p.lat, p.lng]);
                line.setLatLngs(unwrapPoints(points, reference));
            }
        };
        map.on("moveend", alignRoutes);
        map.on("moveend", emitViewport);
        map.whenReady(emitViewport);
        map.on("contextmenu", (e: L.LeafletMouseEvent) => {
            onRightClickRef.current?.(
                e.latlng.lat,
                e.latlng.wrap().lng,
                e.originalEvent.clientX,
                e.originalEvent.clientY,
            );
        });

        return () => {
            map.remove();
            mapRef.current = null;
            pinLayerRef.current = null;
            // A recreated map must refit the active selection (including Strict Mode remounts).
            lastFocusedLocationKeyRef.current = null;
            lastFocusedDetailKeyRef.current = null;
            lastCollectionFitKeyRef.current = null;
        };
    }, []);

    // Every pin on the map, in order of who comes first when they share a spot.
    useEffect(() => {
        const pins: MapPin[] = [];
        const focusTrip = fullScreenTrip ?? selectedTrip;
        const focusLocationKey = focusTrip ? getLocationKey(focusTrip.latitude, focusTrip.longitude) : null;
        const shownTrips = getMostRecentTripsByLocation(trips);
        const mapTrips = fullScreenTrip
            ? [shownTrips.find((trip) => getLocationKey(trip.latitude, trip.longitude) === focusLocationKey) ?? fullScreenTrip]
            : shownTrips;

        tripsByPinRef.current.clear();
        for (const trip of mapTrips) {
            const locationKey = getLocationKey(trip.latitude, trip.longitude);
            const active = locationKey === focusLocationKey;
            const id = `trip:${locationKey}`;
            tripsByPinRef.current.set(id, trip);
            pins.push({
                id,
                kind: "trip",
                label: trip.title,
                latitude: trip.latitude,
                longitude: trip.longitude,
                size: tripMarkerSize(trip, active),
                active,
                icon: (offset) => createTripIcon(trip, active, offset),
                onClick: fullScreenTrip ? undefined : () => {
                    const currentTrip = selectedTripRef.current;
                    if (currentTrip?.trip_id === trip.trip_id && mapRef.current) {
                        // Already open: back to the whole trip, without a refetch.
                        setSelectedActivity(null);
                        setSelectedLodging(null);
                        lastFocusedDetailKeyRef.current = null;
                        lastFocusedLocationKeyRef.current = null;
                        focusMapOnTrip(mapRef.current, currentTrip);
                    } else {
                        onSelectTripByIdRef.current(trip.trip_id);
                    }
                },
            });
        }

        const addStop = (
            pin: Pick<MapPin, "id" | "label" | "className" | "popup" | "icon"> & { active: boolean; onClick: () => void },
            type: "activity" | "stay",
            stop: { latitude: number; longitude: number; thumbnail_url?: string | null },
        ) => pins.push({
            ...pin,
            kind: "stop",
            stop: type,
            latitude: stop.latitude,
            longitude: stop.longitude,
            size: stopMarkerSize(stop, pin.active),
        });

        for (const activity of (focusTrip?.activities ?? []).filter(hasCoordinates)) {
            const active = selectedActivity?.activity_id === activity.activity_id;
            addStop({
                id: `trip-activity:${activity.activity_id}`,
                label: activity.title || "Activity",
                active,
                icon: (offset) => createActivityIcon(activity, active, offset),
                onClick: () => {
                    setSelectedActivity(activity);
                    setSelectedLodging(null);
                    mapRef.current?.flyTo([activity.latitude, activity.longitude], DETAIL_ZOOM, { duration: 0.9 });
                },
            }, "activity", activity);
        }
        for (const lodging of (focusTrip?.lodgings ?? []).filter(hasCoordinates)) {
            const active = selectedLodging?.lodge_id === lodging.lodge_id;
            addStop({
                id: `trip-stay:${lodging.lodge_id}`,
                label: lodging.title || "Stay",
                active,
                icon: (offset) => createLodgingIcon(lodging, active, offset),
                onClick: () => {
                    setSelectedActivity(null);
                    setSelectedLodging(lodging);
                    mapRef.current?.flyTo([lodging.latitude, lodging.longitude], DETAIL_ZOOM, { duration: 0.9 });
                },
            }, "stay", lodging);
        }

        // Plan items. The user's own places carry negative ids; keys match the cards in the plans panel.
        const addPlanStop = (
            key: string,
            type: "activity" | "stay",
            stop: (TripActivity | TripLodging) & { latitude: number; longitude: number },
            icon: (active: boolean, offset: [number, number]) => L.DivIcon,
        ) => {
            const kind = type === "activity" ? "Activity" : "Stay";
            const active = key === openCollectionItemKey;
            addStop({
                id: `plan:${key}`,
                label: [kind, stop.title].filter(Boolean).join(", "),
                className: "plan-stop-marker",
                active,
                icon: (offset) => icon(active, offset),
                onClick: () => onOpenCollectionItemRef.current?.(key, [[stop.latitude, stop.longitude]]),
                popup: showCollectionPopups ? () => planStopPopup(stop, kind) : undefined,
            }, type, stop);
        };
        for (const activity of (collectionActivities ?? []).filter(hasCoordinates)) {
            const id = activity.activity_id;
            addPlanStop(id < 0 ? `custom-${-id}` : `activity-${id}`, "activity", activity, (active, offset) => createActivityIcon(activity, active, offset));
        }
        for (const lodging of (collectionLodgings ?? []).filter(hasCoordinates)) {
            const id = lodging.lodge_id;
            addPlanStop(id < 0 ? `custom-${-id}` : `stay-${id}`, "stay", lodging, (active, offset) => createLodgingIcon(lodging, active, offset));
        }

        pinLayerRef.current?.setPins(pins);
    }, [
        trips, fullScreenTrip, selectedTrip, selectedActivity, selectedLodging, setSelectedActivity, setSelectedLodging,
        collectionActivities, collectionLodgings, openCollectionItemKey, showCollectionPopups,
    ]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || fullScreenTrip) {
            return;
        }

        if (!selectedTrip) {
            if (deselectedByZoomRef.current) {
                // User zoomed out past the threshold — stay at current zoom.
                deselectedByZoomRef.current = false;
            } else {
                // Panel closed manually — fly back to city level.
                if (lastFocusedTripCoordsRef.current) {
                    map.flyTo(lastFocusedTripCoordsRef.current, CITY_LEVEL_ZOOM, { duration: 1.0 });
                }
            }
            lastFocusedLocationKeyRef.current = null;
            return;
        }

        // Include activity + lodging count in the key so the zoom re-fires once the
        // full trip data loads (the cached trip may arrive first with empty arrays).
        const focusKey = `${selectedTrip.trip_id}:${selectedTrip.activities.length}:${selectedTrip.lodgings.length}`;
        if (lastFocusedLocationKeyRef.current === focusKey) {
            return;
        }

        lastFocusedLocationKeyRef.current = focusKey;
        lastFocusedTripCoordsRef.current = [selectedTrip.latitude, selectedTrip.longitude];

        focusMapOnTrip(map, selectedTrip);
    }, [selectedTrip, fullScreenTrip]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) {
            return;
        }

        if (selectedActivity) {
            const key = `activity:${selectedActivity.activity_id}`;
            if (lastFocusedDetailKeyRef.current !== key) {
                lastFocusedDetailKeyRef.current = key;
                if (hasCoordinates(selectedActivity)) {
                    map.flyTo([selectedActivity.latitude, selectedActivity.longitude], DETAIL_ZOOM, { duration: 0.8 });
                }
            }
            return;
        }

        if (selectedLodging) {
            const key = `lodging:${selectedLodging.lodge_id}`;
            if (lastFocusedDetailKeyRef.current !== key) {
                lastFocusedDetailKeyRef.current = key;
                if (hasCoordinates(selectedLodging)) {
                    map.flyTo([selectedLodging.latitude, selectedLodging.longitude], DETAIL_ZOOM, { duration: 0.8 });
                }
            }
            return;
        }

        // Closing a stop goes back to the whole trip.
        if (lastFocusedDetailKeyRef.current && selectedTripRef.current) focusMapOnTrip(map, selectedTripRef.current);
        lastFocusedDetailKeyRef.current = null;
    }, [selectedActivity, selectedLodging]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;

        collectionRouteLinesRef.current.forEach((line) => line.remove());
        collectionRouteLinesRef.current = [];

        const activities = (collectionActivities ?? []).filter(hasCoordinates);
        const lodgings = (collectionLodgings ?? []).filter(hasCoordinates);
        const routes = (collectionJourneys ?? []).filter((journey) => journey.mode !== "flight" && hasRouteCoordinates(journey));
        if (activities.length === 0 && lodgings.length === 0 && routes.length === 0) {
            lastCollectionFitKeyRef.current = null;
            collectionPointsRef.current = [];
            return;
        }

        const points = [...activities, ...lodgings].map((stop): [number, number] => [stop.latitude, stop.longitude]);
        collectionPointsRef.current = points;

        for (const journey of routes) {
            if (!hasRouteCoordinates(journey)) continue;
            const origin: [number, number] = [journey.origin_latitude, journey.origin_longitude];
            const destination: [number, number] = [journey.destination_latitude, journey.destination_longitude];
            const line = L.polyline(unwrapPoints([origin, destination], map.getCenter().lng), {
                color: TRAVEL_COLOR,
                weight: 4,
                opacity: 0.85,
                dashArray: "8 8",
            })
                .addTo(map)
                .bindTooltip(`${journeyModeMeta(journey.mode).label}: ${journeyTitle(journey)}`);
            collectionRouteLinesRef.current.push(line);
            points.push(origin, destination);
        }

        if (points.length > 0) {
            const fitKey = `${collectionFocusKey ?? 0}:${points
                .map(([latitude, longitude]) => `${latitude.toFixed(6)},${longitude.toFixed(6)}`)
                .sort()
                .join("|")}`;
            if (lastCollectionFitKeyRef.current !== fitKey) {
                lastCollectionFitKeyRef.current = fitKey;
                const bounds = L.latLngBounds(unwrapPoints(points, map.getCenter().lng));
                if (bounds.isValid()) {
                    map.flyToBounds(bounds, { padding: [120, 100], maxZoom: TRIP_MAX_ZOOM, duration: 1.1 });
                }
            }
        }
    }, [collectionActivities, collectionLodgings, collectionJourneys, collectionFocusKey]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !collectionFocusPoints?.length) return;
        map.flyToBounds(L.latLngBounds(unwrapPoints(collectionFocusPoints, map.getCenter().lng)), {
            padding: [120, 100], maxZoom: DETAIL_ZOOM, duration: 0.8,
        });
    }, [collectionFocusPoints]);

    // Auto-deselect when the user zooms out far enough that the selected trip
    // no longer makes sense at the current scale.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !selectedTrip) return;

        const points = getTripPoints(selectedTrip);
        const bounds = L.latLngBounds(unwrapPoints(points, map.getCenter().lng));

        // The zoom level that would naturally fit this trip. Cap at TRIP_MAX_ZOOM
        // so a single-point trip (which would return maxZoom) doesn't set an
        // absurdly high threshold.
        const fitZoom = Math.min(
            map.getBoundsZoom(bounds, false, L.point(120, 100)),
            TRIP_MAX_ZOOM,
        );

        function onZoomEnd() {
            // Don't interfere when the user is viewing fullscreen trip detail.
            if (fullScreenTripRef.current) return;
            const currentZoom = mapRef.current?.getZoom() ?? Infinity;
            if (currentZoom < fitZoom - 4) {
                deselectedByZoomRef.current = true;
                onSelectTripByIdRef.current(null);
            }
        }

        map.on("zoomend", onZoomEnd);
        return () => { map.off("zoomend", onZoomEnd); };
    }, [selectedTrip]);

    useEffect(() => {
        const map = mapRef.current;
        const container = mapContainerRef.current;
        if (!map || !container) {
            return;
        }

        let resizeTimer: ReturnType<typeof setTimeout> | null = null;
        const observer = new ResizeObserver(() => {
            if (resizeTimer) clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                map.invalidateSize({ animate: false });
                // Opening the sidebar changes the available width after the first fit.
                // Refit against the settled size so international stops stay on screen.
                const trip = fullScreenTripRef.current ?? selectedTripRef.current;
                const points = trip
                    ? (selectedActivityRef.current || selectedLodgingRef.current ? [] : getTripPoints(trip))
                    : collectionFocusPointsRef.current ?? collectionPointsRef.current;
                if (points.length > 0) {
                    map.fitBounds(L.latLngBounds(unwrapPoints(points, map.getCenter().lng)), {
                        padding: [120, 100], maxZoom: TRIP_MAX_ZOOM, animate: false,
                    });
                }
            }, 150);
        });
        observer.observe(container);
        return () => {
            if (resizeTimer) clearTimeout(resizeTimer);
            observer.disconnect();
        };
    }, []);

    return <div ref={mapContainerRef} className="h-full w-full" />;
}
