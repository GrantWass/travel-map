"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

import { sanitizeNextPath } from "@/lib/auth-navigation";
import { useAuthStore } from "@/stores/auth-store";
import { supabase } from "@/lib/supabase";

export default function AuthBootstrap({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const pathname = usePathname();
    const status = useAuthStore((state) => state.status);
    const user = useAuthStore((state) => state.user);
    const myProfile = useAuthStore((state) => state.myProfile);
    const isHydratedFromCache = useAuthStore((state) => state.isHydratedFromCache);
    const initializeFromCache = useAuthStore((state) => state.initializeFromCache);
    const setMyProfile = useAuthStore((state) => state.setMyProfile);
    const refreshSession = useAuthStore((state) => state.refreshSession);
    const refreshMyProfile = useAuthStore((state) => state.refreshMyProfile);

    useEffect(() => {
        initializeFromCache();
    }, [initializeFromCache]);

    useEffect(() => {
        if (!isHydratedFromCache) {
            return;
        }

        void refreshSession();
    }, [isHydratedFromCache, refreshSession]);

    useEffect(() => {
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === "SIGNED_OUT" && !session) {
                useAuthStore.getState().clearAuthState();
                return;
            }
            // Signup handles session hydration after the account profile exists.
            if (window.location.pathname === "/signup") return;
            if (session?.access_token && (event === "SIGNED_IN" || event === "TOKEN_REFRESHED")) {
                void useAuthStore.getState().refreshSession();
            }
        });
        return () => subscription.unsubscribe();
    }, []);

    useEffect(() => {
        if (isHydratedFromCache && status === "authenticated" && pathname === "/signup") {
            const next = new URLSearchParams(window.location.search).get("next");
            router.replace(sanitizeNextPath(next));
        }
    }, [isHydratedFromCache, pathname, router, status]);

    useEffect(() => {
        if (status !== "authenticated" || !user?.user_id) {
            setMyProfile(null);
            return;
        }

        if (myProfile?.user?.user_id === user.user_id) {
            return;
        }

        void refreshMyProfile(user.user_id);
    }, [myProfile?.user?.user_id, refreshMyProfile, setMyProfile, status, user?.user_id]);

    return <>{children}</>;
}
