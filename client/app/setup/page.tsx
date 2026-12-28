import { redirect } from "next/navigation";

import { buildSignupHref, sanitizeNextPath } from "@/lib/auth-navigation";

export default async function SetupPage({ searchParams }: {
    searchParams: Promise<{ next?: string }>;
}) {
    const { next } = await searchParams;
    redirect(buildSignupHref({ nextPath: sanitizeNextPath(typeof next === "string" ? next : null) }));
}
