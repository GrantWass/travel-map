import L from "leaflet";
import "leaflet/dist/leaflet.css";

/** The middle of the US, until there is something better to show. */
export const DEFAULT_CENTER: [number, number] = [39.5, -98.35];

/** Every map in the app: same tiles, zoom buttons and world wrapping. */
export function createBaseMap(container: HTMLElement, options: L.MapOptions, tileOptions?: L.TileLayerOptions): L.Map {
    const map = L.map(container, {
        minZoom: 2,
        worldCopyJump: true,
        zoomControl: false,
        attributionControl: false,
        ...options,
    });
    L.tileLayer(`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${process.env.NEXT_PUBLIC_CARTO_API_KEY ?? ""}`, {
        maxZoom: 19,
        minZoom: 2,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/">CARTO</a>',
        ...tileOptions,
    }).addTo(map);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    return map;
}
