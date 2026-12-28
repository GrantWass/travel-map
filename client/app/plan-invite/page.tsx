import type { Metadata } from "next";

import PlanInvite from "./plan-invite";

export const metadata: Metadata = {
    title: "Join a travel plan",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
};

export default function PlanInvitePage() {
    return <PlanInvite />;
}
