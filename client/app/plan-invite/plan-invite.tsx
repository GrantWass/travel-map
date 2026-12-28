"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { acceptPlanEditorInvite, ApiError } from "@/lib/api-client";
import { buildSignupHref, PLAN_EDITOR_INVITE_PATH } from "@/lib/auth-navigation";
import { useAuthStore } from "@/stores/auth-store";
import { useTripMapStore } from "@/stores/trip-map-store";

const INVITE_STORAGE_KEY = "travel-map.plan-editor-invite";

export default function PlanInvite() {
    const router = useRouter();
    const authStatus = useAuthStore((state) => state.status);
    const user = useAuthStore((state) => state.user);
    const [token, setToken] = useState<string | null | undefined>(undefined);
    const [joining, setJoining] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const fragment = window.location.hash.slice(1);
        let invite = fragment || null;
        try {
            if (fragment) window.sessionStorage.setItem(INVITE_STORAGE_KEY, fragment);
            else invite = window.sessionStorage.getItem(INVITE_STORAGE_KEY);
        } catch {
            // The invite can still be used by an authenticated recipient in this tab.
        }
        if (fragment) window.history.replaceState(window.history.state, "", PLAN_EDITOR_INVITE_PATH);
        setToken(invite && /^[A-Za-z0-9_-]{43}$/.test(invite) ? invite : null);
    }, []);

    async function join() {
        if (!token) return;
        setJoining(true);
        setError(null);
        try {
            await acceptPlanEditorInvite(token);
        } catch (error) {
            setError(error instanceof ApiError ? error.message : "Couldn’t join the plan. Try again.");
            setJoining(false);
            return;
        }

        try {
            window.sessionStorage.removeItem(INVITE_STORAGE_KEY);
        } catch {
            // The server has already claimed the invite.
        }
        const plans = useTripMapStore.getState();
        if (!plans.plansPanelOpen) plans.togglePlansPanel();
        router.replace("/");
    }

    const button = "inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50";

    return (
        <main className="flex min-h-dvh items-center justify-center bg-background px-4">
            <div className="w-full max-w-sm space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
                <h1 className="text-xl font-semibold">Join a travel plan</h1>
                {token === undefined || authStatus === "loading" ? (
                    <p role="status" className="text-sm text-muted-foreground">Opening invitation…</p>
                ) : token === null ? (
                    <p className="text-sm text-muted-foreground">This invite link is incomplete. Open the full link you were sent, or ask the plan’s owner for a new one.</p>
                ) : authStatus === "authenticated" ? (
                    <>
                        <p className="text-sm text-muted-foreground">
                            The plan will appear in your Plans tab, where you can edit it with the owner.
                        </p>
                        {user?.email && <p className="break-words text-xs text-muted-foreground">{user.email}</p>}
                        <button type="button" onClick={() => void join()} disabled={joining} className={button}>
                            {joining ? "Joining…" : "Join plan"}
                        </button>
                    </>
                ) : (
                    <>
                        <p className="text-sm text-muted-foreground">Sign in or create an account to accept the invitation.</p>
                        <Link href={buildSignupHref({ nextPath: PLAN_EDITOR_INVITE_PATH })} className={button}>Continue</Link>
                    </>
                )}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            </div>
        </main>
    );
}
