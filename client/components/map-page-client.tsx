"use client";

import dynamic from "next/dynamic";

import TravelMap from "@/components/travel-map";
import { ONBOARDING_STEPS } from "@/lib/onboarding-steps";
import type { Trip } from "@/lib/api-types";
import { useAuthStore } from "@/stores/auth-store";
import { useTripMapStore } from "@/stores/trip-map-store";

const OnboardingTour = dynamic(() => import("@/components/onboarding-tour"));

interface MapPageClientProps {
  initialPublicTrips: Trip[];
  initialDeferredTripIds?: number[];
}

export default function MapPageClient({ initialPublicTrips, initialDeferredTripIds }: MapPageClientProps) {
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const refreshSession = useAuthStore((state) => state.refreshSession);

  const plansOpen = useTripMapStore((state) => state.plansPanelOpen);
  const showTour = status === "authenticated" && user && !plansOpen && !user.completed_onboarding_tours?.includes("welcome");

  function handleTourComplete() {
    void refreshSession();
  }

  return (
    <>
      <TravelMap
        initialPublicTrips={initialPublicTrips}
        initialDeferredTripIds={initialDeferredTripIds}
      />
      {showTour && (
        <OnboardingTour key={user.user_id} steps={ONBOARDING_STEPS} onComplete={handleTourComplete} />
      )}
    </>
  );
}
