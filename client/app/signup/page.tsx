"use client";

import { Suspense, useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MapPin, Loader2 } from "lucide-react";
import BrandNameButton from "@/components/brand-name-button";
import { getStoredInviteToken, persistInviteToken, PLAN_EDITOR_INVITE_PATH, sanitizeNextPath } from "@/lib/auth-navigation";
import { API_BASE_URL, setAuthToken, claimSmsInvite } from "@/lib/api-client";
import type { User } from "@/lib/api-types";
import { useAuthStore } from "@/stores/auth-store";
import { supabase } from "@/lib/supabase";

type Mode = "signup" | "signin";

export default function SignUpPage() {
    return (
        <Suspense fallback={<div className="app-page" />}>
            <SignUpContent />
        </Suspense>
    );
}

function SignUpContent() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const setAuthenticatedUser = useAuthStore((state) => state.setAuthenticatedUser);
    const [mode, setMode] = useState<Mode>("signup");
    const [form, setForm] = useState({ name: "", email: "", password: "" });
    const [error, setError] = useState("");
    const [isLoading, setIsLoading] = useState(false);
    const [resetSent, setResetSent] = useState(false);
    const [isSendingReset, setIsSendingReset] = useState(false);

    const isSignup = mode === "signup";
    const inviteTokenFromQuery = searchParams.get("invite");
    const nextPath = sanitizeNextPath(searchParams.get("next"));
    const inviteToken = (inviteTokenFromQuery || getStoredInviteToken())?.trim() || null;

    const isPlanInvite = nextPath === PLAN_EDITOR_INVITE_PATH;

    useEffect(() => {
        if (inviteTokenFromQuery) {
            persistInviteToken(inviteTokenFromQuery);
        }
    }, [inviteTokenFromQuery]);

    function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
        setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    }

    async function handleForgotPassword() {
        setError("");
        setResetSent(false);
        if (!form.email.trim()) {
            setError("Enter your email address above, then click Forgot password.");
            return;
        }
        setIsSendingReset(true);
        try {
            const { error: resetError } = await supabase.auth.resetPasswordForEmail(form.email.trim(), {
                redirectTo: `${window.location.origin}/`,
            });
            if (resetError) throw resetError;
            setResetSent(true);
        } catch {
            setError("Could not send reset email. Please try again.");
        } finally {
            setIsSendingReset(false);
        }
    }

    async function loginWithCredentials(email: string, password: string): Promise<User | null> {
        // Try Supabase auth first
        const { data: sbData, error: sbError } = await supabase.auth.signInWithPassword({ email, password });
        if (!sbError && sbData.session) {
            const user = await loadSupabaseUser(sbData.session.access_token);
            if (user) return user;
        }

        // Fall back to legacy login (for users not yet migrated to Supabase)
        const response = await fetch(`${API_BASE_URL}/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ email, password }),
        });
        const data = await response.json();
        if (!response.ok) {
            setError(data.error || "Invalid email or password");
            return null;
        }
        if (typeof data?.auth_token === "string" && data.auth_token.trim()) {
            setAuthToken(data.auth_token);
        }
        if (!data?.user || typeof data.user.user_id !== "number") {
            setError("Login succeeded but user session data is missing.");
            return null;
        }
        return data.user as User;
    }

    async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
        e.preventDefault();
        setError("");
        setIsLoading(true);

        try {
            const email = form.email.trim().toLowerCase();
            const password = form.password;
            let user: User | null;

            if (isSignup) {
                const name = form.name.trim();
                if (!name) {
                    setError("Enter the name you want people to see.");
                    return;
                }
                const { data, error: signupError } = await supabase.auth.signUp({ email, password });
                if (!data.session) {
                    setError(signupError?.message || "Could not create your account. Please try again.");
                    return;
                }
                const accessToken = data.session.access_token;
                const response = await fetch(`${API_BASE_URL}/create-user`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${accessToken}`,
                    },
                    credentials: "include",
                    body: JSON.stringify({ name, email, password }),
                });
                if (!response.ok) {
                    const result = await response.json();
                    await supabase.auth.signOut();
                    setError(response.status === 409
                        ? "An account with this email already exists. Sign in instead."
                        : result.error || "Could not create your account.");
                    return;
                }
                user = await loadSupabaseUser(accessToken);
                if (!user) {
                    setError("Your account was created. Switch to sign in to continue.");
                    return;
                }
            } else {
                user = await loginWithCredentials(email, password);
                if (!user) return;
            }

            if (inviteToken) {
                try {
                    await claimSmsInvite(inviteToken);
                    persistInviteToken(null);
                } catch {
                    // Keep the pending friend invitation so it can be retried.
                }
            }

            setAuthenticatedUser(user);
            if (isPlanInvite) {
                window.location.replace(nextPath);
                return;
            }
            router.replace(nextPath);
        } catch {
            setError("Something went wrong. Please try again.");
        } finally {
            setIsLoading(false);
        }
    }

    const inputClass = "app-field h-11 px-3";

    function switchMode() {
        setMode(isSignup ? "signin" : "signup");
        setError("");
        setResetSent(false);
    }

    return (
        <main className="app-page grid h-dvh overflow-y-auto px-5 py-8">
            <div className="app-surface m-auto w-full max-w-sm rounded-3xl p-6 sm:p-8">
                <div className="mb-6 flex items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                        <MapPin className="size-5" aria-hidden="true" />
                    </div>
                    <BrandNameButton className="text-xl text-foreground" />
                </div>

                <h1 className="text-3xl font-semibold tracking-tight">
                    {isSignup ? "Create your account" : "Welcome back"}
                </h1>
                {isPlanInvite && (
                    <p className="mt-2 text-sm text-muted-foreground">
                        {isSignup ? "Create an account" : "Sign in"} to join the plan and edit it together.
                    </p>
                )}

                <form onSubmit={handleSubmit} className="mt-6 grid gap-4">
                    {isSignup && (
                        <label className="grid gap-1.5 text-sm font-medium">
                            Display name
                            <input name="name" autoComplete="nickname" required maxLength={100} disabled={isLoading} value={form.name} onChange={handleChange} className={inputClass} />
                        </label>
                    )}
                    <label className="grid gap-1.5 text-sm font-medium">
                        Email
                        <input name="email" type="email" autoComplete="email" required disabled={isLoading} value={form.email} onChange={handleChange} className={inputClass} />
                    </label>
                    <div className="grid gap-1.5 text-sm font-medium">
                        <label htmlFor="password">Password</label>
                        <input id="password" name="password" type="password" autoComplete={isSignup ? "new-password" : "current-password"} required minLength={isSignup ? 8 : undefined} aria-describedby={isSignup ? "password-hint" : undefined} disabled={isLoading} value={form.password} onChange={handleChange} className={inputClass} />
                        {isSignup && <p id="password-hint" className="text-xs font-normal text-muted-foreground">At least 8 characters</p>}
                    </div>

                    {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
                    {resetSent && <p role="status" className="text-sm text-muted-foreground">Check your email for a password reset link.</p>}

                    <button type="submit" disabled={isLoading} className="flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60">
                        {isLoading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                        {isLoading ? "Please wait…" : isSignup ? "Create account" : "Sign in"}
                    </button>
                    {!isSignup && (
                        <button type="button" disabled={isSendingReset || isLoading} onClick={handleForgotPassword} className="justify-self-center text-sm text-muted-foreground hover:underline disabled:opacity-50">
                            {isSendingReset ? "Sending…" : "Forgot password?"}
                        </button>
                    )}
                </form>

                <p className="mt-5 text-center text-sm text-muted-foreground">
                    {isSignup ? "Already have an account?" : "New to Travela?"}{" "}
                    <button type="button" disabled={isLoading || isSendingReset} onClick={switchMode} className="font-medium text-primary hover:underline">
                        {isSignup ? "Sign in" : "Create an account"}
                    </button>
                </p>
            </div>
        </main>
    );
}

async function loadSupabaseUser(token: string): Promise<User | null> {
    const response = await fetch(`${API_BASE_URL}/me`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: "include",
    });
    if (!response.ok) return null;
    const { user } = await response.json();
    return typeof user?.user_id === "number" ? user as User : null;
}
