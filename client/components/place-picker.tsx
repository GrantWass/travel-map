"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, MapPin, X } from "lucide-react";

import { isLocalScript } from "@/lib/english-place";
import type { PlaceCenter, PlaceOption } from "@/lib/client-types";

const PinMapPicker = dynamic(() => import("@/components/pin-map-picker"), { ssr: false });

type PlaceSearchMode = "city" | "address";

interface PlaceSuggestion {
    label: string;
    latitude?: number;
    longitude?: number;
    address: string;
    placeId?: string;
    needsDetails?: boolean;
}

interface PlacePickerProps {
    label: string;
    placeholder?: string;
    value: PlaceOption | null;
    onChange: (value: PlaceOption | null) => void;
    mode?: PlaceSearchMode;
    cityContext?: PlaceCenter | null;
    allowMapPin?: boolean;
}

export default function PlacePicker({
    label,
    placeholder = "Search for a place",
    value,
    onChange,
    mode = "address",
    cityContext = null,
    allowMapPin = false,
}: PlacePickerProps) {
    const editingSelectionRef = useRef(false);
    const [query, setQuery] = useState(value?.label || "");
    const [results, setResults] = useState<PlaceSuggestion[]>([]);
    const [isOpen, setIsOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [isResolvingSelection, setIsResolvingSelection] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [mapPickerOpen, setMapPickerOpen] = useState(false);
    // Ties the autocomplete keystrokes to the details call that ends the search.
    const sessionTokenRef = useRef<string>("");
    if (!sessionTokenRef.current && typeof crypto !== "undefined") {
        sessionTokenRef.current = crypto.randomUUID();
    }

    async function selectResult(result: PlaceSuggestion) {
        if (!result.needsDetails || !result.placeId) {
            onChange({
                label: result.label,
                address: result.address,
                latitude: result.latitude!,
                longitude: result.longitude!,
            });
            setQuery(result.label);
            setIsOpen(false);
            setSearchError(null);
            return;
        }

        setIsResolvingSelection(true);
        setSearchError(null);
        try {
            const params = new URLSearchParams({
                place_id: result.placeId,
                session_token: sessionTokenRef.current,
            });
            const response = await fetch(`/api/places/details?${params.toString()}`, {
                cache: "no-store",
            });
            const payload = await response.json();
            if (!response.ok || typeof payload?.latitude !== "number") {
                throw new Error("lookup failed");
            }
            const label = isLocalScript(result.label) && payload.label ? payload.label : result.label;
            onChange({
                label,
                address: payload.address ?? result.address,
                latitude: payload.latitude,
                longitude: payload.longitude,
            });
            setQuery(label);
            setIsOpen(false);
        } catch {
            setSearchError("That place could not be resolved. Please try another result.");
            setIsOpen(true);
        } finally {
            setIsResolvingSelection(false);
            if (typeof crypto !== "undefined") {
                sessionTokenRef.current = crypto.randomUUID();
            }
        }
    }

    useEffect(() => {
        if (editingSelectionRef.current) {
            editingSelectionRef.current = false;
            return;
        }
        setQuery(value?.label || "");
    }, [value?.label]);

    useEffect(() => {
        const trimmed = query.trim();
        if (!isOpen || trimmed.length < 2) {
            setResults([]);
            setIsLoading(false);
            setSearchError(null);
            return;
        }

        const controller = new AbortController();
        let active = true;
        setIsLoading(true);
        setSearchError(null);
        const timeoutId = window.setTimeout(async () => {
            try {
                const params = new URLSearchParams({
                    q: trimmed,
                    mode,
                });

                if (mode === "address" && cityContext) {
                    params.set("near_lat", `${cityContext.latitude}`);
                    params.set("near_lon", `${cityContext.longitude}`);
                }

                if (sessionTokenRef.current) {
                    params.set("session_token", sessionTokenRef.current);
                }

                const response = await fetch(`/api/places?${params.toString()}`, {
                    cache: "no-store",
                    signal: controller.signal,
                });
                const payload = await response.json();
                if (!response.ok) {
                    throw new Error(payload?.error || "Could not search places");
                }

                if (active) {
                    setResults(Array.isArray(payload?.places) ? payload.places : []);
                }
            } catch (error) {
                if (active && !(error instanceof DOMException && error.name === "AbortError")) {
                    setResults([]);
                    setSearchError("Could not search places right now.");
                }
            } finally {
                if (active) setIsLoading(false);
            }
        }, 250);

        return () => {
            active = false;
            window.clearTimeout(timeoutId);
            controller.abort();
        };
    }, [cityContext, isOpen, mode, query]);

    const showSuggestions = useMemo(() => {
        return isOpen && (isLoading || results.length > 0 || query.trim().length >= 2);
    }, [isLoading, isOpen, query, results.length]);

    return (
        <div className="space-y-2">
            <label className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{label}</label>
            <div className="relative">
                <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-md">
                    <MapPin className="h-4 w-4 text-primary" />
                    <input
                        value={query}
                        onFocus={() => setIsOpen(true)}
                        onBlur={() => {
                            window.setTimeout(() => setIsOpen(false), 120);
                        }}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            if (value) {
                                editingSelectionRef.current = true;
                                onChange(null);
                            }
                        }}
                        placeholder={placeholder}
                        className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
                    />
                    {value ? (
                        <button
                            type="button"
                            onClick={() => {
                                setQuery("");
                                onChange(null);
                            }}
                            className="rounded-full p-1 text-muted-foreground/70 transition-colors hover:bg-secondary hover:text-foreground/80"
                            aria-label="Clear selected place"
                        >
                            <X className="h-3.5 w-3.5" />
                        </button>
                    ) : null}
                </div>

                {showSuggestions ? (
                    <div className="absolute left-0 right-0 z-20 mt-1 max-h-56 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg">
                        {isLoading ? (
                            <div className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Searching places...
                            </div>
                        ) : isResolvingSelection ? (
                            <div className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Finding location...
                            </div>
                        ) : results.length > 0 ? (
                            results.map((result) => (
                                <button
                                    key={`${result.placeId ?? result.label}-${result.latitude ?? ""}-${result.longitude ?? ""}`}
                                    type="button"
                                    onMouseDown={(event) => {
                                        event.preventDefault();
                                        void selectResult(result as PlaceSuggestion);
                                    }}
                                    className="w-full rounded-lg px-3 py-2 text-left text-sm text-foreground/80 transition-all duration-200 hover:bg-secondary hover:shadow-xs"
                                >
                                    {result.label}
                                    {(result as PlaceSuggestion).address &&
                                        (result as PlaceSuggestion).address !== (result as PlaceSuggestion).label && (
                                            <span className="block truncate text-xs text-muted-foreground/70">
                                                {(result as PlaceSuggestion).address}
                                            </span>
                                        )}
                                </button>
                            ))
                        ) : searchError ? (
                            <p role="alert" className="px-3 py-2 text-sm text-destructive">{searchError}</p>
                        ) : (
                            <p className="px-3 py-2 text-sm text-muted-foreground">No places found.</p>
                        )}
                    </div>
                ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
                {value ? (
                    <p className="text-xs text-muted-foreground">
                        Selected: <span className="font-medium text-foreground/80">{value.label}</span>
                    </p>
                ) : (
                    <span className="text-xs text-muted-foreground">
                        {mode === "city" && allowMapPin
                            ? "Search a city, or drop a pin for a precise location."
                            : mode === "city"
                              ? "Pick a broad area like a city or suburb."
                              : "Search an address or drop a pin on the map."}
                    </span>
                )}

                {allowMapPin ? (
                    <button
                        type="button"
                        onClick={() => setMapPickerOpen(true)}
                        className="rounded-full border border-input bg-card px-3 py-1 text-xs font-semibold text-foreground/80 transition-all duration-200 hover:bg-secondary hover:shadow-xs"
                    >
                        Drop pin on map
                    </button>
                ) : null}
            </div>

            <PinMapPicker
                open={mapPickerOpen}
                cityContext={cityContext}
                initialValue={value}
                onClose={() => setMapPickerOpen(false)}
                onConfirm={(place) => {
                    onChange(place);
                    setQuery(place.label);
                }}
            />
        </div>
    );
}
