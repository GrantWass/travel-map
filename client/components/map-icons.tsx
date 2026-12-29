import type { Trip, TripActivity, TripLodging } from "@/lib/api-types";
import L from "leaflet";

import type { MarkerOffset } from "@/lib/marker-layout";

const MAP_MARKER_TITLE_MAX_CHARS = 20;
const MARKER_ACTIVE_BORDER_COLOR = "#d4a055";
const MARKER_POPUP_BADGE_COLOR = "#d97706";
/** Redder than the amber stay pin so the two read apart at a glance. */
const ACTIVITY_PIN_COLOR = "#dc3b26";
const MARKER_PRIMARY_COLOR = "white";
const MARKER_SHADOW = "rgba(0,0,0,0.4)";
const MARKER_GRADIENT_OVERLAY = "linear-gradient(transparent, rgba(0,0,0,0.85))";

function escapeHtml(value: string): string {
    return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function sanitizeImageUrl(raw: string): string {
    // Encode unsafe characters while preserving valid URL structure.
    const trimmed = raw.trim();
    if (!trimmed) {
        return "";
    }
    try {
        return encodeURI(trimmed);
    } catch {
        return "";
    }
}

const MARKER_THUMB_WIDTH = 128;

// Hosts allowed through the Next image optimizer (mirrors next.config.mjs).
const OPTIMIZER_HOST_SUFFIXES = ["amazonaws.com", "images.unsplash.com", "placehold.co"];

// Markers render at 50-80px, so serve a small optimized variant instead of the
// full-size stored image when possible; other hosts fall back to the raw URL.
function markerImageUrl(raw: string): string {
    const url = sanitizeImageUrl(raw);
    if (!url || url === "/placeholder-trip.svg") return "";
    if (url.startsWith("/")) {
        return url;
    }
    try {
        const hostname = new URL(url).hostname;
        const isOptimizable = OPTIMIZER_HOST_SUFFIXES.some(
            (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
        );
        if (!isOptimizable) {
            return url;
        }
        // q must stay within next.config images.qualities (default [75]) or the
        // optimizer rejects the request with a 400.
        return `/_next/image?url=${encodeURIComponent(url)}&w=${MARKER_THUMB_WIDTH}&q=75`;
    } catch {
        return url;
    }
}

const MARKER_IMG_ATTRS = `loading="lazy" decoding="async" onerror="this.style.display='none'"`;

// Glyph fallbacks used anywhere a
// marker would show a photo but none is available.
function pinGlyphSvg(px: number, color = MARKER_POPUP_BADGE_COLOR): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${px}" height="${px}" aria-hidden="true">
                <path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" fill="${color}"></path>
                <circle cx="12" cy="10" r="3" fill="${MARKER_PRIMARY_COLOR}"></circle>
            </svg>`;
}

function activityGlyphSvg(px: number): string {
    return pinGlyphSvg(px, ACTIVITY_PIN_COLOR);
}

function lodgingGlyphSvg(px: number): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${px}" height="${px}" aria-hidden="true">
                <path d="M12 2.8 3.2 9.9a1.6 1.6 0 0 0-.6 1.25V19.4c0 .88.72 1.6 1.6 1.6h15.6c.88 0 1.6-.72 1.6-1.6v-8.25c0-.49-.22-.95-.6-1.25Z" fill="${MARKER_POPUP_BADGE_COLOR}"></path>
                <path d="M10.1 21v-5.1c0-.61.49-1.1 1.1-1.1h1.6c.61 0 1.1.49 1.1 1.1V21Z" fill="${MARKER_PRIMARY_COLOR}"></path>
                <rect x="15.4" y="13.4" width="2.4" height="2.4" rx="0.4" fill="${MARKER_PRIMARY_COLOR}"></rect>
                <rect x="6.2" y="13.4" width="2.4" height="2.4" rx="0.4" fill="${MARKER_PRIMARY_COLOR}"></rect>
            </svg>`;
}

function stayBadgeSvg(): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
        <path d="M3 7v11M21 10v8M3 14h18M7 10h11a3 3 0 0 1 3 3v1H3v-3a4 4 0 0 1 4-4Z" fill="none" stroke="${MARKER_PRIMARY_COLOR}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></path>
    </svg>`;
}

function truncateTripMarkerTitle(value: string, maxLength: number): string {
    const trimmed = value.trim();
    if (!trimmed) {
        return "Untitled trip";
    }
    if (trimmed.length <= maxLength) {
        return trimmed;
    }
    return `${trimmed.slice(0, Math.max(maxLength - 3, 1)).trimEnd()}...`;
}

const STOP_PHOTO_SIZE = 48;
const STOP_GLYPH_SIZE = 32;

export function stopMarkerSize(stop: { thumbnail_url?: string | null }, isActive = false): number {
    const hasPhoto = Boolean(markerImageUrl(stop.thumbnail_url || ""));
    return isActive ? (hasPhoto ? 56 : 38) : (hasPhoto ? STOP_PHOTO_SIZE : STOP_GLYPH_SIZE);
}

export function tripMarkerSize(trip: Trip, isActive: boolean): number {
    const hasPhoto = Boolean(markerImageUrl(trip.thumbnail_url || ""));
    return isActive ? (hasPhoto ? 80 : 38) : (hasPhoto ? 64 : 32);
}

/** Centers an icon on its location, shifted by `offset` when it shares the spot. */
function iconPlacement(size: number, [x, y]: MarkerOffset): Pick<L.DivIconOptions, "iconSize" | "iconAnchor" | "popupAnchor"> {
    return { iconSize: [size, size], iconAnchor: [size / 2 - x, size / 2 - y], popupAnchor: [x, y] };
}

function glyphMarker(className: string, glyph: (size: number) => string, size: number, offset: MarkerOffset = [0, 0]): L.DivIcon {
    return L.divIcon({
        className,
        html: glyph(size),
        ...iconPlacement(size, offset),
    });
}

export function createTripIcon(trip: Trip, isActive: boolean, offset: MarkerOffset = [0, 0]): L.DivIcon {

    const safeAltTitle = escapeHtml(trip.title);
    const safeLabelTitle = escapeHtml(truncateTripMarkerTitle(trip.title, MAP_MARKER_TITLE_MAX_CHARS));
    const imageUrl = markerImageUrl(trip.thumbnail_url || "");
    if (!imageUrl) return glyphMarker("photo-marker", (px) => pinGlyphSvg(px), isActive ? 38 : 32, offset);

    const size = isActive ? 80 : 64;
    return L.divIcon({
        className: "photo-marker",
        html: `
    <div style="width:${size}px;height:${size}px;position:relative;cursor:pointer;">
        <div style="
        position:relative;
        width:100%;height:100%;border-radius:12px;overflow:hidden;
        border:${isActive ? `3px solid ${MARKER_ACTIVE_BORDER_COLOR}` : `2px solid ${MARKER_PRIMARY_COLOR}`};
        box-shadow:0 4px 20px ${MARKER_SHADOW};
        background:${MARKER_PRIMARY_COLOR};
        display:flex;align-items:center;justify-content:center;
        ">
        <img
            src="${imageUrl}"
            alt="${safeAltTitle}"
            ${MARKER_IMG_ATTRS}
            style="display:block;width:100%;height:100%;object-fit:cover;"
        />
        <div style="
            position:absolute;left:0;right:0;bottom:0;padding:4px 6px;
            background:${MARKER_GRADIENT_OVERLAY};
            color:${MARKER_PRIMARY_COLOR};font-size:10px;font-weight:600;font-family:system-ui,sans-serif;
        ">${safeLabelTitle}</div>
        </div>
    </div>
    `,
        ...iconPlacement(size, offset),
    });
}

const CLUSTER_SIZE = 72;
const STOP_GROUP_SIZE = 40;

function countBadge(count: number): string {
    return `<div style="
        position:absolute;top:-6px;right:-6px;
        min-width:20px;height:20px;padding:0 5px;border-radius:10px;
        background:${MARKER_POPUP_BADGE_COLOR};border:2px solid ${MARKER_PRIMARY_COLOR};
        display:flex;align-items:center;justify-content:center;
        font-size:10px;font-weight:700;color:${MARKER_PRIMARY_COLOR};font-family:system-ui,sans-serif;
        box-shadow:0 1px 4px ${MARKER_SHADOW};line-height:1;box-sizing:border-box;
    ">${count}</div>`;
}

/** The same icon, showing how many pins sit at this spot. */
export function withCount(icon: L.DivIcon, count: number): L.DivIcon {
    return L.divIcon({ ...icon.options, html: `<div style="position:relative;width:100%;height:100%;">${icon.options.html}${countBadge(count)}</div>` });
}

/** Several plan or trip stops: a count, ringed in the colors of what's inside. */
export function createStopGroupIcon(activityCount: number, count: number): L.DivIcon {
    const share = Math.round((activityCount / count) * 100);
    return L.divIcon({
        className: "stop-group-marker",
        html: `
    <div style="width:${STOP_GROUP_SIZE}px;height:${STOP_GROUP_SIZE}px;padding:5px;box-sizing:border-box;border-radius:50%;cursor:pointer;
        background:conic-gradient(${ACTIVITY_PIN_COLOR} 0 ${share}%,${MARKER_POPUP_BADGE_COLOR} ${share}% 100%);
        box-shadow:0 0 0 2px ${MARKER_PRIMARY_COLOR},0 2px 10px 2px ${MARKER_SHADOW};">
        <div style="width:100%;height:100%;border-radius:50%;background:${MARKER_PRIMARY_COLOR};display:flex;align-items:center;justify-content:center;
            font-size:14px;font-weight:700;line-height:1;color:#292014;font-family:system-ui,sans-serif;">${count}</div>
    </div>`,
        ...iconPlacement(STOP_GROUP_SIZE, [0, 0]),
    });
}

export function createClusterIcon(trip: Trip, count: number): L.DivIcon {
    const safeAltTitle = escapeHtml(trip.title);
    const safeLabelTitle = escapeHtml(truncateTripMarkerTitle(trip.title, MAP_MARKER_TITLE_MAX_CHARS));
    const imageUrl = markerImageUrl(trip.thumbnail_url || "");
    const size = imageUrl ? CLUSTER_SIZE : 48;

    return L.divIcon({
        className: "cluster-photo-marker",
        html: `
<div style="width:${size}px;height:${size}px;position:relative;cursor:pointer;">
    ${imageUrl ? `<div style="
        position:relative;width:100%;height:100%;border-radius:12px;overflow:hidden;
        border:2.5px solid ${MARKER_POPUP_BADGE_COLOR};
        box-shadow:0 4px 20px ${MARKER_SHADOW};
        background:${MARKER_PRIMARY_COLOR};
    ">
        <img src="${imageUrl}" alt="${safeAltTitle}" ${MARKER_IMG_ATTRS} style="display:block;width:100%;height:100%;object-fit:cover;" />
        <div style="
            position:absolute;left:0;right:0;bottom:0;padding:4px 6px;
            background:${MARKER_GRADIENT_OVERLAY};
            color:${MARKER_PRIMARY_COLOR};font-size:10px;font-weight:600;font-family:system-ui,sans-serif;
        ">${safeLabelTitle}</div>
    </div>` : pinGlyphSvg(size)}
    ${countBadge(count)}
</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
    });
}

export function createActivityIcon(activity: TripActivity, isActive: boolean, offset: MarkerOffset = [0, 0]): L.DivIcon {
    const safeTitle = escapeHtml(activity.title || "Activity");
    const imageUrl = markerImageUrl(activity.thumbnail_url || "");
    if (!imageUrl) return glyphMarker("activity-marker", activityGlyphSvg, isActive ? 38 : STOP_GLYPH_SIZE, offset);

    const size = isActive ? 56 : STOP_PHOTO_SIZE;

    return L.divIcon({
        className: "activity-marker",
        html: `
    <div style="
        width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;
        border:${isActive ? `3px solid ${MARKER_ACTIVE_BORDER_COLOR}` : "none"};
        box-shadow:0 2px 12px ${MARKER_SHADOW};cursor:pointer;
        position:relative;
    ">
        <img
        src="${imageUrl}"
        alt="${safeTitle}"
        ${MARKER_IMG_ATTRS}
        style="width:100%;height:100%;object-fit:cover;"
        />
    </div>
    `,
        ...iconPlacement(size, offset),
    });
}

export function createLodgingIcon(lodging: TripLodging, isActive: boolean, offset: MarkerOffset = [0, 0]): L.DivIcon {
    const imageUrl = markerImageUrl(lodging.thumbnail_url || "");
    if (!imageUrl) return glyphMarker("lodging-marker", lodgingGlyphSvg, isActive ? 38 : STOP_GLYPH_SIZE, offset);

    const size = isActive ? 56 : STOP_PHOTO_SIZE;
    const safeTitle = escapeHtml(lodging.title || "Stay");

    return L.divIcon({
        className: "lodging-marker",
        html: `
    <div style="width:${size}px;height:${size}px;position:relative;cursor:pointer;">
        <div style="
        position:absolute;inset:0;border-radius:50%;overflow:hidden;
        border:${isActive ? `3px solid ${MARKER_ACTIVE_BORDER_COLOR}` : "none"};
        box-shadow:0 2px 12px ${MARKER_SHADOW};
        "><img src="${imageUrl}" alt="${safeTitle}" ${MARKER_IMG_ATTRS} style="display:block;width:100%;height:100%;object-fit:cover;" /></div>
        <div style="position:absolute;right:-3px;bottom:-3px;width:20px;height:20px;border-radius:50%;background:${MARKER_POPUP_BADGE_COLOR};display:flex;align-items:center;justify-content:center;box-shadow:0 1px 5px ${MARKER_SHADOW};">${stayBadgeSvg()}</div>
    </div>
    `,
        ...iconPlacement(size, offset),
    });
}
