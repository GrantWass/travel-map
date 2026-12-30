"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

import { createActivityIcon, createLodgingIcon, stopMarkerSize } from "@/components/map-icons";
import { PinLayer, type MapPin } from "@/components/pin-layer";
import { RouteLines } from "@/components/route-lines";
import type { PlanJourney, SharedPlanStop } from "@/lib/api-client";
import { unwrapPoints } from "@/lib/map-geography";

export interface SharedMapStop {
    /** Matches the stop's card in the list. */
    key: string;
    kind: "activity" | "stay";
    stop: SharedPlanStop & { latitude: number; longitude: number };
}

interface SharedPlanMapProps {
    stops: SharedMapStop[];
    journeys: PlanJourney[];
    /** What to keep in view: the open item, or the whole plan. */
    focusPoints: [number, number][];
    openKey: string | null;
    onOpen: (key: string) => void;
}

/** From this width the map has its own pane, so scrolling over it can zoom. */
const OWN_PANE_QUERY = "(min-width: 1024px)";

function fit(map: L.Map, points: [number, number][], animate: boolean) {
    if (points.length === 0) return;
    const { x, y } = map.getSize();
    const options = { padding: [Math.min(100, x * 0.12), Math.min(100, y * 0.15)] as [number, number], maxZoom: 14 };
    const bounds = L.latLngBounds(unwrapPoints(points, map.getCenter().lng));
    if (animate) map.flyToBounds(bounds, { ...options, duration: 0.8 });
    else map.fitBounds(bounds, { ...options, animate: false });
}

export default function SharedPlanMap({ stops, journeys, focusPoints, openKey, onOpen }: SharedPlanMapProps) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const pinsRef = useRef<PinLayer | null>(null);
    const routesRef = useRef<RouteLines | null>(null);
    const focusRef = useRef(focusPoints);
    const fittedRef = useRef<[number, number][] | null>(null);
    useEffect(() => { focusRef.current = focusPoints; }, [focusPoints]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const map = L.map(container, {
            center: [39.5, -98.35],
            zoom: 4,
            minZoom: 2,
            worldCopyJump: true,
            zoomControl: false,
            scrollWheelZoom: false,
            attributionControl: false,
        });
        L.control.zoom({ position: "bottomright" }).addTo(map);
        L.tileLayer(`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${process.env.NEXT_PUBLIC_CARTO_API_KEY ?? ""}`, {
            subdomains: "abcd",
            maxZoom: 19,
        }).addTo(map);
        fit(map, focusRef.current, false);
        fittedRef.current = focusRef.current;

        mapRef.current = map;
        pinsRef.current = new PinLayer(map);
        routesRef.current = new RouteLines(map);

        const resizeObserver = new ResizeObserver(() => {
            if (window.matchMedia(OWN_PANE_QUERY).matches) map.scrollWheelZoom.enable();
            else map.scrollWheelZoom.disable();
            const before = map.getSize();
            map.invalidateSize({ animate: false });
            if (!before.equals(map.getSize())) fit(map, focusRef.current, false);
        });
        resizeObserver.observe(container);

        return () => {
            resizeObserver.disconnect();
            map.remove();
            mapRef.current = null;
            pinsRef.current = null;
            routesRef.current = null;
        };
    }, []);

    useEffect(() => { routesRef.current?.setJourneys(journeys); }, [journeys]);

    useEffect(() => {
        pinsRef.current?.setPins(stops.map(({ key, kind, stop }): MapPin => {
            const active = key === openKey;
            return {
                id: key,
                kind: "stop",
                stop: kind,
                label: [kind === "activity" ? "Activity" : "Stay", stop.title].filter(Boolean).join(", "),
                className: "plan-stop-marker",
                latitude: stop.latitude,
                longitude: stop.longitude,
                size: stopMarkerSize(stop, active),
                active,
                icon: (offset) => kind === "activity"
                    ? createActivityIcon({ ...stop, trip_id: 0, activity_id: 0, location: null, description: null }, active, offset)
                    : createLodgingIcon({ ...stop, trip_id: 0, lodge_id: 0, description: null }, active, offset),
                onClick: () => onOpen(key),
            };
        }));
    }, [stops, openKey, onOpen]);

    useEffect(() => {
        if (!mapRef.current || fittedRef.current === focusPoints) return;
        fittedRef.current = focusPoints;
        fit(mapRef.current, focusPoints, true);
    }, [focusPoints]);

    return <div ref={containerRef} className="isolate h-full w-full" />;
}
