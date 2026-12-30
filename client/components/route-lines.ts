import L from "leaflet";

import type { PlanJourney } from "@/lib/api-client";
import { TRAVEL_COLOR, journeyModeMeta, journeyTitle, mappedRoutes, routePoints } from "@/lib/journeys";
import { unwrapPoints } from "@/lib/map-geography";

/** Draws a plan's travel lines, keeping them on the copy of the world in view. */
export class RouteLines {
    private lines: L.Polyline[] = [];

    constructor(private map: L.Map) {
        map.on("moveend", this.align, this);
    }

    setJourneys(journeys: PlanJourney[]) {
        this.lines.forEach((line) => line.remove());
        this.lines = mappedRoutes(journeys).map((journey) => L.polyline(
            unwrapPoints(routePoints([journey]), this.map.getCenter().lng),
            { color: TRAVEL_COLOR, weight: 4, opacity: 0.85, dashArray: "8 8" },
        )
            .addTo(this.map)
            .bindTooltip(`${journeyModeMeta(journey.mode).label}: ${journeyTitle(journey)}`));
    }

    private align() {
        const reference = this.map.getCenter().lng;
        for (const line of this.lines) {
            const points = (line.getLatLngs() as L.LatLng[]).map((p): [number, number] => [p.lat, p.lng]);
            line.setLatLngs(unwrapPoints(points, reference));
        }
    }
}
