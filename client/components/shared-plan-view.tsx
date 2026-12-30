"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowRight, BedDouble, MapPin, Notebook, Plane } from "lucide-react";

import { JourneyCard } from "@/components/journey-form";
import SharedItinerary from "@/components/shared-itinerary";
import type { SharedMapStop } from "@/components/shared-plan-map";
import StopItemCard, { ACTIVITY_CARD_CONFIG, LODGING_CARD_CONFIG, StopSection } from "@/components/stop-item-card";
import type { PlanJourney, SharedPlan, SharedPlanStop } from "@/lib/api-client";
import { routePoints, sortJourneys } from "@/lib/journeys";
import { cn } from "@/lib/utils";

// Leaflet touches window at import time, so only load the map client-side.
const SharedPlanMap = dynamic(() => import("@/components/shared-plan-map"), { ssr: false });

function hasValidCoordinates(stop: SharedPlanStop): stop is SharedMapStop["stop"] {
    return Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude)
        && Math.abs(stop.latitude!) <= 90 && Math.abs(stop.longitude!) <= 180;
}

const stopKey = (groupIndex: number, kind: SharedMapStop["kind"], index: number) => `${groupIndex}-${kind}-${index}`;
const cardId = (key: string) => `shared-item-${key}`;

function countLabel(count: number, one: string, many: string) {
    return count > 0 ? `${count} ${count === 1 ? one : many}` : null;
}

export default function SharedPlanView({ plan }: { plan: SharedPlan }) {
    const [openKey, setOpenKey] = useState<string | null>(null);

    const { stops, journeys, pointsByKey, allPoints } = useMemo(() => {
        const stops = plan.groups.flatMap((group, gi) => [
            ...group.activities.map((stop, index) => ({ key: stopKey(gi, "activity", index), kind: "activity" as const, stop })),
            ...group.lodgings.map((stop, index) => ({ key: stopKey(gi, "stay", index), kind: "stay" as const, stop })),
        ]).filter((entry): entry is SharedMapStop => hasValidCoordinates(entry.stop));
        const journeys = plan.groups.flatMap((group) => group.journeys ?? []);
        const pointsByKey = new Map<string, [number, number][]>([
            ...stops.map(({ key, stop }): [string, [number, number][]] => [key, [[stop.latitude, stop.longitude]]]),
            ...journeys.map((journey): [string, [number, number][]] => [`journey-${journey.journey_id}`, routePoints([journey])]),
        ]);
        return { stops, journeys, pointsByKey, allPoints: [...pointsByKey.values()].flat() };
    }, [plan]);

    const openPoints = openKey ? pointsByKey.get(openKey) : undefined;
    const focusPoints = openPoints?.length ? openPoints : allPoints;
    const hasMap = allPoints.length > 0;

    const toggle = (key: string) => setOpenKey((current) => (current === key ? null : key));
    const openFromMap = useCallback((key: string) => {
        setOpenKey(key);
        // Let the card expand first, so all of it is brought into view.
        window.setTimeout(() => document.getElementById(cardId(key))?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
    }, []);

    const summary = [
        countLabel(journeys.length, "travel leg", "travel legs"),
        countLabel(plan.groups.reduce((total, group) => total + group.lodgings.length, 0), "stay", "stays"),
        countLabel(plan.groups.reduce((total, group) => total + group.activities.length, 0), "activity", "activities"),
    ].filter(Boolean).join(" · ");

    function stopCard(stop: SharedPlanStop, kind: SharedMapStop["kind"], groupIndex: number, index: number) {
        const key = stopKey(groupIndex, kind, index);
        return (
            <StopItemCard
                key={key}
                id={cardId(key)}
                item={{ ...stop, title: stop.title || (kind === "activity" ? "Untitled activity" : "Untitled stay") }}
                thumbnailUrl={stop.thumbnail_url}
                isExpanded={openKey === key}
                onSelect={() => toggle(key)}
                config={kind === "activity" ? ACTIVITY_CARD_CONFIG : LODGING_CARD_CONFIG}
            />
        );
    }

    return (
        <main className={cn(
            "h-dvh overflow-y-auto bg-card [overflow-wrap:anywhere]",
            hasMap && "lg:grid lg:grid-cols-[440px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:overflow-hidden",
        )}>
            <header className={cn("mx-auto w-full max-w-2xl px-4 py-4 sm:px-6", hasMap && "lg:max-w-none lg:border-b lg:border-r lg:border-border lg:px-5")}>
                <Link href="/" className="flex w-fit items-center gap-2 text-sm font-medium text-primary hover:text-primary/80">
                    <Notebook className="h-4 w-4" />
                    Made with Travela
                </Link>
                <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground">{plan.scope || "Travel plans"}</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                    {plan.owner_name ? `Put together by ${plan.owner_name}` : "Put together by a fellow traveler"}
                </p>
                {summary && <p className="mt-1 text-xs text-muted-foreground">{summary}</p>}
            </header>

            {hasMap && (
                <div className="h-72 border-y border-border sm:h-96 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-full lg:border-y-0">
                    <SharedPlanMap stops={stops} journeys={journeys} focusPoints={focusPoints} openKey={openKey} onOpen={openFromMap} />
                </div>
            )}

            <div className={cn(
                "mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-5 sm:px-6",
                hasMap && "lg:col-start-1 lg:row-start-2 lg:max-w-none lg:overflow-y-auto lg:border-r lg:border-border lg:px-5",
            )}>
                {plan.groups.length > 1 && (
                    <nav aria-label="Jump to plan" className="flex flex-wrap gap-2">
                        {plan.groups.map((group, index) => (
                            <a key={group.name} href={`#shared-group-${index}`} title={group.name} className="max-w-full truncate rounded-lg border border-border px-3 py-2 text-xs font-medium text-primary hover:bg-secondary">
                                {group.name}
                            </a>
                        ))}
                    </nav>
                )}
                {plan.groups.length === 0 && <p className="text-sm text-muted-foreground">This plan is empty.</p>}

                {plan.groups.map((group, gi) => (
                    <section key={group.name} id={`shared-group-${gi}`} className={cn("flex min-w-0 flex-shrink-0 scroll-mt-4 flex-col gap-5", gi > 0 && "border-t border-border/70 pt-5")}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <h2 className="min-w-0 text-base font-semibold text-foreground">{group.name === plan.scope ? "Plan" : group.name}</h2>
                            {group.itinerary && <SharedItinerary group={group} itinerary={group.itinerary} />}
                        </div>
                        <StopSection title={<><Plane className="h-3.5 w-3.5 text-sky-500" /> <span className="text-sky-700">Travel</span></>}>
                            {sortJourneys(group.journeys ?? []).map((journey) => {
                                const key = `journey-${journey.journey_id}`;
                                return <JourneyCard key={key} id={cardId(key)} journey={journey} isExpanded={openKey === key} onToggleExpanded={() => toggle(key)} />;
                            })}
                        </StopSection>
                        <StopSection title={<><BedDouble className="h-3.5 w-3.5 text-stay" /> <span className="text-stay-ink">Stays</span></>}>
                            {group.lodgings.map((stop, index) => stopCard(stop, "stay", gi, index))}
                        </StopSection>
                        <StopSection title={<><MapPin className="h-3.5 w-3.5 text-activity" /> <span className="text-activity-ink">Activities</span></>}>
                            {group.activities.map((stop, index) => stopCard(stop, "activity", gi, index))}
                        </StopSection>
                    </section>
                ))}

                <footer className="flex flex-col items-center gap-3 border-t border-border/70 pt-5 text-center">
                    <p className="text-xs text-muted-foreground">Read only · Reopen this link for the latest updates.</p>
                    <Link href="/" className="inline-flex items-center gap-2 text-sm font-medium text-primary transition-colors hover:text-primary/80">
                        Want to plan your own trips? Start planning
                        <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                </footer>
            </div>
        </main>
    );
}
