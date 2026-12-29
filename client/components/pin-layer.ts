import L from "leaflet";

import { createStopGroupIcon, withCount } from "@/components/map-icons";
import { nearbyLongitude, unwrapPoints } from "@/lib/map-geography";
import { SPREAD_ZOOM, UNGROUPED_ZOOM, isSamePlace, layoutPins, pinScale, type LayoutPin, type MarkerOffset } from "@/lib/marker-layout";

export interface MapPin extends LayoutPin {
    /** Stable, so a pin keeps its marker (and open popup) between updates. */
    id: string;
    /** Names the pin for hovering and screen readers. */
    label: string;
    stop?: "activity" | "stay";
    className?: string;
    icon: (offset: MarkerOffset) => L.DivIcon;
    onClick?: () => void;
    popup?: () => HTMLElement;
}

interface DrawnMarker { marker: L.Marker; look: string; click: () => void }

/** Draws pins on a map, regrouping them as it zooms. */
export class PinLayer {
    private pins: MapPin[] = [];
    private drawn = new Map<string, DrawnMarker>();

    constructor(private map: L.Map, private groupTrips?: (ids: string[]) => L.DivIcon) {
        map.on("moveend", this.draw, this);
    }

    setPins(pins: MapPin[]) {
        this.pins = pins;
        this.draw();
    }

    private draw() {
        const { map } = this;
        const zoom = Math.round(map.getZoom());
        const reference = map.getCenter().lng;
        const pins = this.pins.map((pin) => ({ ...pin, longitude: nearbyLongitude(pin.longitude, reference) }));
        map.getContainer().style.setProperty("--pin-scale", String(pinScale(zoom)));

        const stale = new Set(this.drawn.keys());
        for (const placed of layoutPins(pins, zoom)) {
            if (placed.type === "group") {
                const members = placed.members.map((index) => pins[index]);
                const isTrips = members[0].kind === "trip";
                const icon = isTrips && this.groupTrips
                    ? this.groupTrips(members.map((pin) => pin.id))
                    : createStopGroupIcon(members.filter((pin) => pin.stop === "activity").length, members.length);
                const names = members.slice(0, 6).map((pin) => pin.label);
                if (members.length > names.length) names.push(`and ${members.length - names.length} more`);
                const key = `group:${members.map((pin) => pin.id).sort().join("|")}`;
                stale.delete(key);
                this.place(key, placed, icon, {
                    label: `${members.length} ${isTrips ? "trips" : "places"}: ${names.join("; ")}`,
                    className: "pin-group",
                    zIndex: isTrips ? 0 : 500,
                    click: () => this.zoomInto(members),
                });
                continue;
            }
            const pin = pins[placed.index];
            const covered = placed.covers.map((index) => pins[index]);
            const icon = pin.icon(placed.offset);
            stale.delete(pin.id);
            this.place(pin.id, placed, covered.length > 0 ? withCount(icon, covered.length + 1) : icon, {
                label: pin.label,
                className: pin.className,
                active: Boolean(pin.active),
                zIndex: pin.active ? 1000 : pin.kind === "stop" ? 500 : 0,
                click: () => {
                    if (covered.length > 0) this.zoomInto([pin, ...covered]);
                    else pin.onClick?.();
                },
                popup: pin.popup,
            });
        }
        for (const key of stale) {
            this.drawn.get(key)?.marker.remove();
            this.drawn.delete(key);
        }
    }

    private place(
        key: string,
        { latitude, longitude }: { latitude: number; longitude: number },
        icon: L.DivIcon,
        { label, className, active, zIndex, click, popup }: { label: string; className?: string; active?: boolean; zIndex: number; click: () => void; popup?: () => HTMLElement },
    ) {
        const look = `${icon.options.html}|${icon.options.iconAnchor}`;
        let entry = this.drawn.get(key);
        if (!entry) {
            const created: DrawnMarker = { marker: L.marker([latitude, longitude], { icon, riseOnHover: true }), look, click };
            created.marker.on("click", () => created.click());
            created.marker.on("keypress", (event) => {
                if ((event as unknown as L.LeafletKeyboardEvent).originalEvent.key === "Enter") created.click();
            });
            created.marker.addTo(this.map);
            this.drawn.set(key, created);
            entry = created;
        } else if (entry.look !== look) {
            entry.marker.setIcon(icon);
            entry.look = look;
        }
        entry.click = click;
        const { marker } = entry;
        const position = marker.getLatLng();
        if (position.lat !== latitude || position.lng !== longitude) marker.setLatLng([latitude, longitude]);
        marker.setZIndexOffset(zIndex);
        if (popup && !marker.getPopup()) marker.bindPopup(popup(), { maxWidth: 240, maxHeight: 150, offset: [0, -16] });
        if (!popup && marker.getPopup()) marker.unbindPopup();

        // Changing the icon resets these.
        const element = marker.getElement();
        if (!element) return;
        element.classList.add("map-pin", ...(className ? [className] : []));
        element.setAttribute("aria-label", label);
        element.title = label;
        if (active === undefined) element.removeAttribute("aria-current");
        else element.setAttribute("aria-current", String(active));
    }

    /** Zoom until these pins come apart: side by side at one address, or each in its own spot. */
    private zoomInto(pins: MapPin[]) {
        const { map } = this;
        const bounds = L.latLngBounds(unwrapPoints(pins.map((pin) => [pin.latitude, pin.longitude]), map.getCenter().lng));
        const oneAddress = pins.every((pin) => isSamePlace(pins[0], pin));
        const deepest = oneAddress && map.getZoom() < SPREAD_ZOOM ? SPREAD_ZOOM : UNGROUPED_ZOOM;
        const zoom = Math.min(deepest, Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds, false, L.point(120, 100))));
        map.flyTo(bounds.getCenter(), zoom, { duration: 0.8 });
    }
}
