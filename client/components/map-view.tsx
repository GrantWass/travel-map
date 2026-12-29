"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import { nearbyLongitude, unwrapPoints, viewportBounds } from "@/lib/map-geography";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";

import { useTripMapStore } from "@/stores/trip-map-store";
import type { TripActivity, TripLodging, Trip } from "@/lib/api-types";
import type { MapBounds, PlanJourney } from "@/lib/api-client";
import { TRAVEL_COLOR, hasRouteCoordinates, journeyModeMeta, journeyTitle } from "@/lib/journeys";
import { isSamePlace, spreadMarkers, type MarkerOffset, type MarkerSpot } from "@/lib/marker-layout";
import { activeTripMarkerSize, createTripIcon, createClusterIcon, createActivityIcon, createLodgingIcon, stopMarkerSize } from "@/components/map-icons";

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

function toMarkerSpot(stop: { latitude: number; longitude: number; thumbnail_url?: string | null }): MarkerSpot {
    return { latitude: stop.latitude, longitude: stop.longitude, size: stopMarkerSize(stop) };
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

/** Changing a marker's icon resets its classes, so this follows every icon change. */
function markPlanStop(marker: L.Marker, label: string, isOpen: boolean) {
    const element = marker.getElement();
    element?.setAttribute("aria-label", label);
    element?.setAttribute("aria-current", String(isOpen));
    element?.classList.add("plan-stop-marker");
}

function bindPlanStopPopup(marker: L.Marker, stop: TripActivity | TripLodging, kind: string) {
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
    marker.bindPopup(content, { maxWidth: 240, maxHeight: 150, offset: [0, -16] });
}

function clearMarkers(markers: L.Marker[]) {
    markers.forEach((marker) => marker.remove());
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
    const clusterGroupRef = useRef<L.MarkerClusterGroup | null>(null);
    const tripMarkersRef = useRef<L.Marker[]>([]);
    const tripMarkersByLocationRef = useRef(new Map<string, { marker: L.Marker; trip: Trip; offset: MarkerOffset }>());
    const activeTripLocationRef = useRef<string | null>(null);
    const detailMarkersRef = useRef<L.Marker[]>([]);
    const collectionMarkersRef = useRef<L.Marker[]>([]);
    const collectionMarkersByKeyRef = useRef(new Map<string, { marker: L.Marker; label: string; icon: (isActive: boolean) => L.DivIcon }>());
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
        let isInitialViewport = true;
        const emitViewport = () => {
            persistMapView(map);
            const bounds = map.getBounds();
            onViewportChangeRef.current?.(viewportBounds(
                bounds.getSouth(), bounds.getNorth(), bounds.getWest(), bounds.getEast(),
            ), isInitialViewport);
            isInitialViewport = false;
        };
        const alignMarkers = () => {
            const reference = map.getCenter().lng;
            for (const marker of [...tripMarkersRef.current, ...detailMarkersRef.current, ...collectionMarkersRef.current]) {
                const position = marker.getLatLng();
                const lng = nearbyLongitude(position.lng, reference);
                if (lng !== position.lng) marker.setLatLng([position.lat, lng]);
            }
            for (const line of collectionRouteLinesRef.current) {
                const points = (line.getLatLngs() as L.LatLng[]).map((p): [number, number] => [p.lat, p.lng]);
                line.setLatLngs(unwrapPoints(points, reference));
            }
        };
        map.on("moveend", alignMarkers);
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
            // A recreated map must refit the active selection (including Strict Mode remounts).
            lastFocusedLocationKeyRef.current = null;
            lastFocusedDetailKeyRef.current = null;
            lastCollectionFitKeyRef.current = null;
        };
    }, []);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) {
            return;
        }

        // Remove previous cluster group and markers.
        if (clusterGroupRef.current) {
            map.removeLayer(clusterGroupRef.current);
            clusterGroupRef.current = null;
        }
        clearMarkers(tripMarkersRef.current);
        tripMarkersRef.current = [];
        tripMarkersByLocationRef.current.clear();

        const mostRecentTrips = getMostRecentTripsByLocation(trips);

        if (fullScreenTrip) {
            const fullScreenKey = getLocationKey(fullScreenTrip.latitude, fullScreenTrip.longitude);
            const representative =
                mostRecentTrips.find((trip) => getLocationKey(trip.latitude, trip.longitude) === fullScreenKey) ?? fullScreenTrip;
            const marker = L.marker([representative.latitude, nearbyLongitude(representative.longitude, map.getCenter().lng)], {
                icon: createTripIcon(representative, true),
            }).addTo(map);
            tripMarkersRef.current.push(marker);
            tripMarkersByLocationRef.current.set(fullScreenKey, { marker, trip: representative, offset: [0, 0] });
            activeTripLocationRef.current = fullScreenKey;
            return;
        }

        // Use a cluster group in overview mode so dense areas don't overlap.
        const clusterGroup = (L as unknown as { markerClusterGroup: (opts: object) => L.MarkerClusterGroup })
            .markerClusterGroup({
                showCoverageOnHover: false,
                maxClusterRadius: 40,
                disableClusteringAtZoom: 11,
                iconCreateFunction: (cluster: L.MarkerCluster) => {
                    const childMarkers = cluster.getAllChildMarkers();
                    const clusterTrips = childMarkers
                        .map((m: L.Marker) => (m as unknown as { _trip: Trip })._trip)
                        .filter(Boolean);
                    // Pick the highest-priority trip; fall back to most recent date.
                    const best = clusterTrips.reduce((a: Trip, b: Trip) => {
                        const sa = a.priority_score ?? -1;
                        const sb = b.priority_score ?? -1;
                        if (sb !== sa) return sb > sa ? b : a;
                        return getTripTimestamp(b.date) > getTripTimestamp(a.date) ? b : a;
                    });
                    return createClusterIcon(best, cluster.getChildCount());
                },
            });
        clusterGroupRef.current = clusterGroup;

        const selectedLocationKey = selectedTrip ? getLocationKey(selectedTrip.latitude, selectedTrip.longitude) : null;
        // Sized for the selected state, so picking one never covers its neighbor.
        const tripOffsets = spreadMarkers(mostRecentTrips.map((trip) => ({ latitude: trip.latitude, longitude: trip.longitude, size: activeTripMarkerSize(trip) })));
        for (const [index, trip] of mostRecentTrips.entries()) {
            const offset = tripOffsets[index];
            const tripLocationKey = getLocationKey(trip.latitude, trip.longitude);
            const isActive = selectedLocationKey !== null && selectedLocationKey === tripLocationKey;
            const marker = L.marker([trip.latitude, nearbyLongitude(trip.longitude, map.getCenter().lng)], {
                icon: createTripIcon(trip, isActive, offset),
            });
            (marker as unknown as { _trip: Trip })._trip = trip;
            marker.on("click", () => {
                    const currentTrip = selectedTripRef.current;
                    const currentMap = mapRef.current;
                    if (currentTrip && currentTrip.trip_id === trip.trip_id && currentMap) {
                        // Same trip clicked while already selected — clear any detail selection
                        // and re-zoom to the full trip bounds without a refetch.
                        setSelectedActivity(null);
                        setSelectedLodging(null);
                        lastFocusedDetailKeyRef.current = null;
                        lastFocusedLocationKeyRef.current = null;
                        focusMapOnTrip(currentMap, currentTrip);
                    } else {
                        onSelectTripById(trip.trip_id);
                    }
                });
            clusterGroup.addLayer(marker);
            tripMarkersRef.current.push(marker);
            tripMarkersByLocationRef.current.set(tripLocationKey, { marker, trip, offset });
        }

        map.addLayer(clusterGroup);
        activeTripLocationRef.current = selectedTripRef.current
            ? getLocationKey(selectedTripRef.current.latitude, selectedTripRef.current.longitude)
            : null;
    }, [trips, fullScreenTrip, setSelectedActivity, setSelectedLodging]);

    // Selection changes are frequent. Update only the affected marker icons instead
    // of destroying and recreating the complete marker cluster.
    useEffect(() => {
        if (fullScreenTrip) return;

        const previousKey = activeTripLocationRef.current;
        const nextKey = selectedTrip ? getLocationKey(selectedTrip.latitude, selectedTrip.longitude) : null;
        if (previousKey === nextKey) return;

        if (previousKey) {
            const previous = tripMarkersByLocationRef.current.get(previousKey);
            if (previous) previous.marker.setIcon(createTripIcon(previous.trip, false, previous.offset));
        }
        if (nextKey) {
            const next = tripMarkersByLocationRef.current.get(nextKey);
            if (next) next.marker.setIcon(createTripIcon(next.trip, true, next.offset));
        }
        activeTripLocationRef.current = nextKey;
    }, [selectedTrip, fullScreenTrip]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map) {
            return;
        }

        clearMarkers(detailMarkersRef.current);
        detailMarkersRef.current = [];

        const focusTrip = fullScreenTrip ?? selectedTrip;
        if (!focusTrip) {
            return;
        }

        const activities = focusTrip.activities.filter(hasCoordinates);
        const lodgings = focusTrip.lodgings.filter(hasCoordinates);
        // Start past every trip pin at this spot, not just this trip's.
        const tripPinsRight = Math.max(activeTripMarkerSize(focusTrip) / 2, ...[...tripMarkersByLocationRef.current.values()]
            .filter(({ trip }) => isSamePlace(trip, focusTrip))
            .map(({ trip, offset }) => offset[0] + activeTripMarkerSize(trip) / 2));
        const offsets = spreadMarkers(
            [...activities, ...lodgings].map(toMarkerSpot),
            { latitude: focusTrip.latitude, longitude: focusTrip.longitude, size: tripPinsRight * 2 },
        );

        activities.forEach((activity, index) => {
            const marker = L.marker([activity.latitude, nearbyLongitude(activity.longitude, map.getCenter().lng)], {
                icon: createActivityIcon(activity, selectedActivity?.activity_id === activity.activity_id, offsets[index]),
            })
                .addTo(map)
                .on("click", () => {
                    setSelectedActivity(activity);
                    setSelectedLodging(null);
                    map.flyTo([activity.latitude, activity.longitude], DETAIL_ZOOM, { duration: 0.9 });
                });
            detailMarkersRef.current.push(marker);
        });

        lodgings.forEach((lodging, index) => {
            const marker = L.marker([lodging.latitude, nearbyLongitude(lodging.longitude, map.getCenter().lng)], {
                icon: createLodgingIcon(lodging, selectedLodging?.lodge_id === lodging.lodge_id, offsets[activities.length + index]),
            })
                .addTo(map)
                .on("click", () => {
                    setSelectedActivity(null);
                    setSelectedLodging(lodging);
                    map.flyTo([lodging.latitude, lodging.longitude], DETAIL_ZOOM, { duration: 0.9 });
                });
            detailMarkersRef.current.push(marker);
        });
    }, [
        trips,
        fullScreenTrip,
        selectedTrip,
        selectedActivity,
        selectedLodging,
        setSelectedActivity,
        setSelectedLodging,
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

        collectionMarkersRef.current.forEach((m) => m.remove());
        collectionMarkersRef.current = [];
        collectionMarkersByKeyRef.current.clear();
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

        const points: [number, number][] = [];
        collectionPointsRef.current = points;
        const offsets = spreadMarkers([...activities, ...lodgings].map(toMarkerSpot));

        const addStop = (
            key: string,
            kind: string,
            stop: (TripActivity | TripLodging) & { latitude: number; longitude: number },
            icon: (isActive: boolean) => L.DivIcon,
        ) => {
            const marker = L.marker([stop.latitude, nearbyLongitude(stop.longitude, map.getCenter().lng)], { icon: icon(false) }).addTo(map);
            const label = [kind, stop.title].filter(Boolean).join(", ");
            markPlanStop(marker, label, false);
            const openCard = () => onOpenCollectionItemRef.current?.(key, [[stop.latitude, stop.longitude]]);
            marker.on("click", openCard);
            marker.on("keypress", (event) => {
                if ((event as unknown as L.LeafletKeyboardEvent).originalEvent.key === "Enter") openCard();
            });
            if (showCollectionPopups) bindPlanStopPopup(marker, stop, kind);
            collectionMarkersRef.current.push(marker);
            collectionMarkersByKeyRef.current.set(key, { marker, label, icon });
            points.push([stop.latitude, stop.longitude]);
        };
        // The user's own places carry negative ids here; keys match the cards in the plans panel.
        activities.forEach((activity, index) => {
            const id = activity.activity_id;
            addStop(id < 0 ? `custom-${-id}` : `activity-${id}`, "Activity", activity, (isActive) => createActivityIcon(activity, isActive, offsets[index]));
        });
        lodgings.forEach((lodging, index) => {
            const id = lodging.lodge_id;
            addStop(id < 0 ? `custom-${-id}` : `stay-${id}`, "Stay", lodging, (isActive) => createLodgingIcon(lodging, isActive, offsets[activities.length + index]));
        });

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
    }, [collectionActivities, collectionLodgings, collectionJourneys, collectionFocusKey, showCollectionPopups]);

    // Highlight the open item's pin. Only its icon changes, so an open popup stays.
    useEffect(() => {
        const open = openCollectionItemKey ? collectionMarkersByKeyRef.current.get(openCollectionItemKey) : undefined;
        if (!open) return;
        open.marker.setIcon(open.icon(true)).setZIndexOffset(1000);
        markPlanStop(open.marker, open.label, true);
        return () => {
            // Gone if the plan's markers were rebuilt meanwhile.
            if (!open.marker.getElement()) return;
            open.marker.setIcon(open.icon(false)).setZIndexOffset(0);
            markPlanStop(open.marker, open.label, false);
        };
    }, [openCollectionItemKey, collectionActivities, collectionLodgings, collectionJourneys, collectionFocusKey, showCollectionPopups]);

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
