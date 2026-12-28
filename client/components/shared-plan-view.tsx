"use client";

import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowRight, BedDouble, CalendarRange, MapPin, Notebook, Plane } from "lucide-react";

import type { SharedPlan } from "@/lib/api-client";
import { JOURNEY_ICONS } from "@/components/journey-form";
import { TRAVEL_COLOR, journeyDirectionsUrl, journeyModeMeta, journeySummary, journeyTitle, sortJourneys } from "@/lib/journeys";
import WebsiteChip from "@/components/website-chip";
import CostBadge from "@/components/cost-badge";
import { formatAddress, formatFlightPrice } from "@/lib/utils";
import SharedItinerary from "@/components/shared-itinerary";

// Leaflet touches window at import time, so only load the map client-side.
const SharedPlanMap = dynamic(() => import("@/components/shared-plan-map"), { ssr: false });

/** Thumbnail when a photo exists; otherwise a kind-appropriate icon tile. */
function StopThumb({ src, alt, kind }: { src?: string | null; alt: string; kind: "activity" | "lodging" }) {
    if (src) {
        return (
            <Image
                src={src}
                alt={alt}
                width={48}
                height={48}
                sizes="48px"
                className="h-12 w-12 shrink-0 rounded-full object-cover"
            />
        );
    }
    const Icon = kind === "activity" ? MapPin : BedDouble;
    const wrapClass = kind === "activity"
        ? "bg-gradient-to-br from-violet-100 to-violet-50 text-violet-600"
        : "bg-gradient-to-br from-emerald-100 to-emerald-50 text-emerald-600";
    return (
        <div className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full ${wrapClass}`}>
            <Icon className="h-5 w-5" />
        </div>
    );
}

function StopArticle({
    id,
    title,
    address,
    addressIcon: AddressIcon,
    description,
    linkUrl,
    cost,
    thumbnail,
    kind,
}: {
    id?: string;
    title: string;
    address?: string | null;
    addressIcon?: React.ReactNode;
    description?: string | null;
    linkUrl?: string | null;
    cost?: number | string | null | undefined;
    thumbnail?: string | null;
    kind: "activity" | "lodging";
}) {
    const displayAddress = formatAddress(address);
    return (
        <article id={id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-xl border border-border bg-secondary/50 p-3 scroll-mt-20 transition-all duration-200 hover:shadow-md hover:-translate-y-px">
            <StopThumb src={thumbnail} alt={title || kind} kind={kind} />
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{title || `Untitled ${kind}`}</p>
                {displayAddress && (
                    <p className="mt-0.5 flex w-fit max-w-full items-start gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
                        {AddressIcon}
                        <span className="min-w-0">{displayAddress}</span>
                    </p>
                )}
                {description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>}
                {linkUrl && (
                    <span className="mt-1"><WebsiteChip url={linkUrl} /></span>
                )}
            </div>
            <CostBadge cost={cost} variant="light" className="col-start-2 w-fit max-w-full" />
        </article>
    );
}

function CategoryHeading({
    icon,
    label,
    className,
}: {
    icon: React.ReactNode;
    label: string;
    className: string;
}) {
    return (
        <h3 className={`flex items-center gap-1.5 text-xs font-medium uppercase tracking-widest ${className}`}>
            {icon}
            {label}
        </h3>
    );
}

export default function SharedPlanView({ plan }: { plan: SharedPlan }) {
    const counts = plan.groups.reduce((total, group) => ({
        travel: total.travel + (group.journeys?.length ?? 0),
        stays: total.stays + group.lodgings.length,
        activities: total.activities + group.activities.length,
    }), { travel: 0, stays: 0, activities: 0 });

    return (
        <main className="h-dvh overflow-y-auto [overflow-wrap:anywhere] bg-[linear-gradient(180deg,#f7efe2_0%,#f4f4ef_55%,#eef3f6_100%)] px-3 py-5 sm:px-6 sm:py-10 md:px-8">
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
                <header className="flex items-center justify-between">
                    <Link href="/" className="flex items-center gap-2 text-sm font-medium text-primary hover:text-primary">
                        <Notebook className="h-4 w-4" />
                        Made with Travela
                    </Link>
                </header>

                <div className="rounded-3xl border border-border/80 bg-card/90 p-4 sm:p-6 shadow-xl shadow-black/10 backdrop-blur-sm">
                    <p className="text-xs font-semibold uppercase tracking-widest text-primary">Shared travel plans</p>
                    <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
                        {plan.scope ? plan.scope : "Travel plans"}
                    </h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {plan.owner_name ? `Put together by ${plan.owner_name}` : "Put together by a fellow traveler"}
                    </p>

                    <div className="mt-4 flex flex-wrap gap-2 text-xs text-muted-foreground" aria-label="Plan summary">
                        <span className="rounded-full bg-secondary px-3 py-1">{counts.travel} travel {counts.travel === 1 ? "leg" : "legs"}</span>
                        <span className="rounded-full bg-secondary px-3 py-1">{counts.stays} {counts.stays === 1 ? "stay" : "stays"}</span>
                        <span className="rounded-full bg-secondary px-3 py-1">{counts.activities} {counts.activities === 1 ? "activity" : "activities"}</span>
                    </div>
                    {plan.groups.length > 1 && (
                        <nav aria-label="Jump to plan" className="mt-4 flex flex-wrap gap-2">
                            {plan.groups.map((group, index) => (
                                <a key={group.name} href={`#shared-group-${index}`} title={group.name} className="max-w-full truncate rounded-lg border border-border px-3 py-2 text-xs font-medium text-primary hover:bg-secondary">
                                    {group.name}
                                </a>
                            ))}
                        </nav>
                    )}

                    {(plan.groups.some((g) => (g.activities ?? []).length + (g.lodgings ?? []).length > 0)) && (
                        <div className="mt-5">
                            <SharedPlanMap plan={plan} />
                        </div>
                    )}

                    <div className="mt-6 flex flex-col gap-6">
                        {plan.groups.length === 0 && (
                            <p className="text-sm text-muted-foreground">This plan is empty.</p>
                        )}

                        {plan.groups.map((group, gi) => (
                            <section key={group.name} id={`shared-group-${gi}`} className="flex min-w-0 scroll-mt-4 flex-col gap-5 border-t border-border/70 pt-5">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <h2 className="min-w-0 text-base font-semibold text-foreground">{group.name}</h2>
                                    {group.itinerary && <SharedItinerary group={group} itinerary={group.itinerary} />}
                                </div>

                                {(group.journeys ?? []).length > 0 && (
                                    <div className="flex flex-col gap-3">
                                        <CategoryHeading icon={<Plane className="h-3.5 w-3.5" />} label="Travel" className="text-sky-600" />
                                        {sortJourneys(group.journeys ?? []).map((journey) => {
                                            const meta = journeyModeMeta(journey.mode);
                                            const Icon = JOURNEY_ICONS[journey.mode];
                                            const summary = journeySummary(journey);
                                            const directions = journeyDirectionsUrl(journey);
                                            const legs = [...(journey.outbound_legs ?? []), ...(journey.return_legs ?? [])]
                                                .map((leg) => [leg.flight_number, `${leg.origin_code}→${leg.destination_code}`].filter(Boolean).join(" "))
                                                .join(" · ");
                                            return (
                                                <article key={journey.journey_id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-xl border border-border bg-secondary/50 p-3">
                                                    <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: `${TRAVEL_COLOR}1a`, color: TRAVEL_COLOR }}><Icon className="h-5 w-5" /></div>
                                                    <div className="min-w-0 flex-1">
                                                        <p className="text-sm font-medium text-foreground">{journeyTitle(journey)}</p>
                                                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{[meta.label, summary].filter(Boolean).join(" · ")}</p>
                                                        {legs && <p className="mt-1 text-xs text-foreground">{legs}</p>}
                                                        {journey.notes && <p className="mt-2 whitespace-pre-line border-l-2 border-border/70 pl-2 text-[10px] italic leading-relaxed text-muted-foreground/80">{journey.notes}</p>}
                                                        <div className="mt-1 flex flex-wrap items-center gap-2">
                                                            {journey.link_url && <WebsiteChip url={journey.link_url} />}
                                                            {directions && <a href={directions} target="_blank" rel="noreferrer" className="text-xs font-medium hover:underline" style={{ color: TRAVEL_COLOR }}>Directions</a>}
                                                        </div>
                                                    </div>
                                                    {journey.price && <span className="col-start-2 w-fit max-w-full rounded-full bg-stone-900/5 px-2 py-0.5 text-xs font-medium text-muted-foreground">{formatFlightPrice(journey.price)}</span>}
                                                </article>
                                            );
                                        })}
                                    </div>
                                )}

                                {group.lodgings.length > 0 && (
                                    <div className="flex flex-col gap-3">
                                        <CategoryHeading icon={<BedDouble className="h-3.5 w-3.5" />} label="Stays" className="text-emerald-600" />
                                        {group.lodgings.map((item, li) => (
                                            <StopArticle key={`l-${gi}-${li}`} id={`shared-stop-${gi}-lodging-${li}`} title={item.title || ""} address={item.address} addressIcon={<BedDouble className="mt-0.5 h-3 w-3 flex-shrink-0 text-muted-foreground" />} description={item.description} linkUrl={item.link_url} cost={item.cost} thumbnail={item.thumbnail_url} kind="lodging" />
                                        ))}
                                    </div>
                                )}

                                {group.activities.length > 0 && (
                                    <div className="flex flex-col gap-3">
                                        <CategoryHeading icon={<MapPin className="h-3.5 w-3.5" />} label="Activities" className="text-violet-600" />
                                        {group.activities.map((item, ai) => (
                                            <StopArticle key={`a-${gi}-${ai}`} id={`shared-stop-${gi}-activity-${ai}`} title={item.title || ""} address={item.address} addressIcon={<MapPin className="mt-0.5 h-3 w-3 flex-shrink-0 text-muted-foreground" />} description={item.description} linkUrl={item.link_url} cost={item.cost} thumbnail={item.thumbnail_url} kind="activity" />
                                        ))}
                                    </div>
                                )}
                            </section>
                        ))}
                    </div>
                </div>

                <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground/70">
                    <CalendarRange className="h-3 w-3" />
                    Read only · Reopen this link for the latest updates.
                </p>

                <div className="mt-6 flex justify-center">
                    <Link
                        href="/"
                        className="inline-flex items-center gap-2 text-sm font-medium text-primary transition-colors hover:text-primary/80"
                    >
                        Want to plan your own trips? Start planning
                        <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                </div>
            </div>
        </main>
    );
}
