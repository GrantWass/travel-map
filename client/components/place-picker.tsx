"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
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
    const inputId = useId();
    const editingSelectionRef = useRef(false);
    const [query, setQuery] = useState(value?.label || "");
    const [results, setResults] = useState<PlaceSuggestion[]>([]);
    const [activeIndex, setActiveIndex] = useState(0);
    // Enter was pressed before the results arrived; take the top one when they do.
    const pickTopWhenReadyRef = useRef(false);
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

    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
            // Never submit a surrounding form from the place search.
            event.preventDefault();
            if (value || !isOpen || isResolvingSelection || query.trim().length < 2) return;
            if (isLoading) pickTopWhenReadyRef.current = true;
            else if (results.length > 0) void selectResult(results[activeIndex] ?? results[0]);
        } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && isOpen && results.length > 0) {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActiveIndex((index) => (index + step + results.length) % results.length);
        } else if (event.key === "Escape" && isOpen) {
            event.stopPropagation();
            pickTopWhenReadyRef.current = false;
            setIsOpen(false);
        }
    }

    useEffect(() => {
        const trimmed = query.trim();
        pickTopWhenReadyRef.current = false;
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
                    const places: PlaceSuggestion[] = Array.isArray(payload?.places) ? payload.places : [];
                    setResults(places);
                    setActiveIndex(0);
                    if (pickTopWhenReadyRef.current && places.length > 0) void selectResult(places[0]);
                    pickTopWhenReadyRef.current = false;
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
        // selectResult only reads props and refs; re-searching when it changes would be wasteful.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cityContext, isOpen, mode, query]);

    const showSuggestions = useMemo(() => {
        return isOpen && (isLoading || results.length > 0 || query.trim().length >= 2);
    }, [isLoading, isOpen, query, results.length]);

    return (
        <div className="space-y-2">
            {label && <label htmlFor={inputId} className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{label}</label>}
            <div className="relative">
                <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 shadow-md">
                    <MapPin className="h-4 w-4 text-primary" />
                    <input
                        id={inputId}
                        aria-label={label ? undefined : placeholder}
                        autoComplete="off"
                        value={query}
                        onKeyDown={handleKeyDown}
                        onFocus={() => setIsOpen(true)}
                        onBlur={() => {
                            window.setTimeout(() => setIsOpen(false), 120);
                        }}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            setIsOpen(true);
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
                            results.map((result, index) => (
                                <button
                                    key={`${result.placeId ?? result.label}-${result.latitude ?? ""}-${result.longitude ?? ""}`}
                                    type="button"
                                    onMouseDown={(event) => {
                                        event.preventDefault();
                                        void selectResult(result);
                                    }}
                                    onMouseEnter={() => setActiveIndex(index)}
                                    className={`w-full rounded-lg px-3 py-2 text-left text-sm text-foreground/80 ${index === activeIndex ? "bg-secondary" : ""}`}
                                >
                                    {result.label}
                                    {result.address &&
                                        result.address !== result.label && (
                                            <span className="block truncate text-xs text-muted-foreground/70">
                                                {result.address}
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

            {allowMapPin && (
                <>
                    <button
                        type="button"
                        onClick={() => setMapPickerOpen(true)}
                        className="text-xs font-semibold text-primary hover:underline"
                    >
                        Or drop a pin on the map
                    </button>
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
                </>
            )}
        </div>
    );
}
