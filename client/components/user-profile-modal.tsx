"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import Image from "next/image";
import { Trash2, Plus, Settings, Upload, Loader2, Pencil } from "lucide-react";
import { ApiError, updateProfileSettings, uploadImage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import Modal from "@/components/ui/modal";
import ConfirmDialog from "@/components/confirm-dialog";
import UserAvatar from "@/components/user-avatar";
import { User } from "@/lib/api-types";
import { cn, formatTripDate, formatTripDuration } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { DEFAULT_FALLBACK_IMAGE } from "@/lib/trip-constants";

// ─── Component ────────────────────────────────────────────────────────────────

interface UserProfileModalProps {
    profile: User;
    onClose: () => void;
    onSelectTrip?: (tripId: number) => void;
    onAddTrip?: () => void;
    onEditTrip?: (tripId: number) => void;
    canManageTrips?: boolean;
    canEditProfile?: boolean;
    deletingTripId?: number | null;
    onDeleteTrip?: (tripId: number) => void;
    notifiedTripIds?: Set<number>;
}

export default function UserProfileModal({
    profile,
    onClose,
    onSelectTrip,
    onAddTrip,
    onEditTrip,
    canManageTrips = false,
    canEditProfile = false,
    deletingTripId = null,
    onDeleteTrip,
    notifiedTripIds,
}: UserProfileModalProps) {
    const userId = useAuthStore((state) => state.user?.user_id);
    const signOut = useAuthStore((state) => state.signOut);
    const refreshMyProfile = useAuthStore((state) => state.refreshMyProfile);
    const refreshSession = useAuthStore((state) => state.refreshSession);

    const [displayState, setDisplayState] = useState(() => ({
        name: profile.name || "Traveler",
        university: profile.college || "—",
        bio: profile.bio || "",
        imageUrl: profile.profile_image_url,
    }));
    const [formState, setFormState] = useState(() => ({
        nameInput: profile.name || "",
        bioInput: profile.bio || "",
        collegeInput: "",
        profileImageFile: null as File | null,
        profileImagePreviewUrl: null as string | null,
    }));
    const [saveState, setSaveState] = useState({
        isSaving: false,
        error: "",
        success: "",
    });
    const [collegeLookupState, setCollegeLookupState] = useState({
        results: [] as string[],
        isOpen: false,
        isLoading: false,
        error: "",
    });
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [tripToDelete, setTripToDelete] = useState<{ id: number; title: string } | null>(null);

    useEffect(() => {
        setDisplayState({
            name: profile.name || "Traveler",
            university: profile.college || "—",
            bio: profile.bio || "",
            imageUrl: profile.profile_image_url,
        });
        setFormState((current) => {
            if (current.profileImagePreviewUrl) {
                URL.revokeObjectURL(current.profileImagePreviewUrl);
            }

            return {
                nameInput: profile.name || "",
                bioInput: profile.bio || "",
                collegeInput: "",
                profileImageFile: null,
                profileImagePreviewUrl: null,
            };
        });
        setCollegeLookupState({
            results: [],
            isOpen: false,
            isLoading: false,
            error: "",
        });
        setSaveState({ isSaving: false, error: "", success: "" });
        setSettingsOpen(false);
    }, [profile.bio, profile.profile_image_url, profile.name, profile.college]);

    useEffect(() => {
        return () => {
            if (formState.profileImagePreviewUrl) {
                URL.revokeObjectURL(formState.profileImagePreviewUrl);
            }
        };
    }, [formState.profileImagePreviewUrl]);

    const normalizedUniversity = displayState.university.trim();
    const hasSchool = normalizedUniversity !== "" && normalizedUniversity !== "—";

    useEffect(() => {
        if (!settingsOpen || hasSchool || formState.collegeInput.trim().length < 2) {
            setCollegeLookupState((current) => ({
                ...current,
                results: [],
                error: "",
                isLoading: false,
            }));
            return;
        }

        const fetchColleges = async () => {
            try {
                setCollegeLookupState((current) => ({
                    ...current,
                    isLoading: true,
                    error: "",
                }));
                const response = await fetch(`/api/universities?name=${encodeURIComponent(formState.collegeInput)}`);
                const data = await response.json();

                if (!response.ok) {
                    throw new Error(data?.error || "Could not fetch universities");
                }

                setCollegeLookupState((current) => ({
                    ...current,
                    results: Array.isArray(data.universities) ? data.universities : [],
                }));
            } catch (error) {
                console.error("Error fetching universities:", error);
                setCollegeLookupState((current) => ({
                    ...current,
                    results: [],
                    error: "Could not fetch universities right now.",
                }));
            } finally {
                setCollegeLookupState((current) => ({
                    ...current,
                    isLoading: false,
                }));
            }
        };

        const timeoutId = setTimeout(fetchColleges, 300);
        return () => clearTimeout(timeoutId);
    }, [formState.collegeInput, hasSchool, settingsOpen]);

    function handleProfileImageChange(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0] ?? null;
        setSaveState((current) => ({ ...current, success: "", error: "" }));
        setFormState((current) => {
            if (current.profileImagePreviewUrl) {
                URL.revokeObjectURL(current.profileImagePreviewUrl);
            }

            return {
                ...current,
                profileImageFile: file,
                profileImagePreviewUrl: file ? URL.createObjectURL(file) : null,
            };
        });
    }

    async function handleSaveSettings() {
        setSaveState({ isSaving: true, error: "", success: "" });

        try {
            const trimmedName = formState.nameInput.trim();
            if (!trimmedName) {
                setSaveState({ isSaving: false, error: "Name is required.", success: "" });
                return;
            }

            const payload: {
                name?: string;
                bio?: string;
                college?: string;
                profile_image_url?: string;
            } = {};

            if (trimmedName !== displayState.name.trim()) {
                payload.name = trimmedName;
            }

            const trimmedBio = formState.bioInput.trim();
            if (trimmedBio !== (displayState.bio || "").trim()) {
                payload.bio = trimmedBio;
            }

            if (!hasSchool) {
                const trimmedCollege = formState.collegeInput.trim();
                if (trimmedCollege) {
                    payload.college = trimmedCollege;
                }
            }

            if (formState.profileImageFile) {
                const uploadedUrl = await uploadImage(formState.profileImageFile, "profiles");
                payload.profile_image_url = uploadedUrl;
            }

            if (!payload.name && payload.bio === undefined && !payload.college && !payload.profile_image_url) {
                setSaveState({ isSaving: false, error: "", success: "No changes to save." });
                return;
            }

            const response = await updateProfileSettings(payload);
            const updatedUser = response.user;

            const nextName = updatedUser.name || displayState.name;
            const nextUniversity = updatedUser.college || displayState.university;
            const nextBio = (updatedUser.bio ?? "").trim();
            const nextImageUrl = updatedUser.profile_image_url || displayState.imageUrl;

            setDisplayState({
                name: nextName,
                university: nextUniversity,
                bio: nextBio,
                imageUrl: nextImageUrl,
            });

            setFormState((current) => {
                if (current.profileImagePreviewUrl) {
                    URL.revokeObjectURL(current.profileImagePreviewUrl);
                }

                return {
                    nameInput: nextName,
                    bioInput: nextBio,
                    collegeInput: "",
                    profileImageFile: null,
                    profileImagePreviewUrl: null,
                };
            });

            setCollegeLookupState((current) => ({
                ...current,
                results: [],
                isOpen: false,
            }));
    
            await refreshSession();
            await refreshMyProfile(profile.user_id);
            setSaveState((current) => ({ ...current, success: "Profile updated.", error: "" }));
        } catch (error) {
            if (error instanceof ApiError) {
                setSaveState((current) => ({ ...current, error: error.message, success: "" }));
            } else {
                setSaveState((current) => ({ ...current, error: "Could not update profile right now.", success: "" }));
            }
        } finally {
            setSaveState((current) => ({ ...current, isSaving: false }));
        }
    }

    return (
        <>
            <Modal
                onClose={onClose}
                size={settingsOpen ? "md" : "xl"}
                title={displayState.name}
                subtitle={[profile.email, hasSchool && displayState.university].filter(Boolean).join(" · ")}
                closeLabel="Close profile"
                leading={<UserAvatar name={displayState.name} image={(displayState.imageUrl || "").trim()} size={48} />}
                actions={canEditProfile && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => {
                            setSettingsOpen((current) => !current);
                            setSaveState((current) => ({ ...current, error: "", success: "" }));
                        }}
                        aria-label="Profile settings"
                        aria-pressed={settingsOpen}
                        className={cn("rounded-full text-muted-foreground", settingsOpen && "bg-secondary text-foreground")}
                    >
                        <Settings />
                    </Button>
                )}
            >
                    {canEditProfile && settingsOpen ? (
                            <div className="grid gap-4">
                                <label className="grid gap-2">
                                    <span className="text-xs font-medium text-muted-foreground">
                                        Name
                                    </span>
                                    <input
                                        value={formState.nameInput}
                                        onChange={(event) => setFormState((current) => ({ ...current, nameInput: event.target.value }))}
                                        className="app-field h-10"
                                        placeholder="Your name"
                                    />
                                </label>

                                <label className="grid gap-2">
                                    <span className="text-xs font-medium text-muted-foreground">
                                        Bio
                                    </span>
                                    <textarea
                                        value={formState.bioInput}
                                        onChange={(event) => setFormState((current) => ({ ...current, bioInput: event.target.value }))}
                                        rows={3}
                                        placeholder="Tell people what kind of trips and experiences you enjoy."
                                        className="app-field resize-none py-2"
                                    />
                                </label>

                                <div className="grid gap-2">
                                    <span className="text-xs font-medium text-muted-foreground">
                                        Photo
                                    </span>
                                    <div className="flex items-center gap-3">
                                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground transition-colors hover:bg-secondary/50">
                                            <Upload className="h-4 w-4" />
                                            Change photo
                                            <input
                                                type="file"
                                                accept="image/*"
                                                className="sr-only"
                                                onChange={handleProfileImageChange}
                                            />
                                        </label>
                                        {formState.profileImagePreviewUrl ? (
                                            <img
                                                src={formState.profileImagePreviewUrl}
                                                alt="New profile preview"
                                                className="h-10 w-10 rounded-full border border-border object-cover"
                                            />
                                        ) : null}
                                    </div>
                                </div>

                                {!hasSchool ? (
                                    <div className="grid gap-2">
                                        <span className="text-xs font-medium text-muted-foreground">
                                            School
                                        </span>
                                        <div className="relative">
                                            <input
                                                type="text"
                                                value={formState.collegeInput}
                                                onChange={(event) => {
                                                    setFormState((current) => ({ ...current, collegeInput: event.target.value }));
                                                    setCollegeLookupState((current) => ({ ...current, isOpen: true }));
                                                }}
                                                onFocus={() => setCollegeLookupState((current) => ({ ...current, isOpen: true }))}
                                                onBlur={() => {
                                                    window.setTimeout(() => {
                                                        setCollegeLookupState((current) => ({ ...current, isOpen: false }));
                                                    }, 120);
                                                }}
                                                placeholder="Search your school"
                                                className="app-field h-10"
                                            />
                                            {collegeLookupState.isOpen && (
                                                <div className="absolute z-20 mt-1 max-h-44 w-full overflow-y-auto rounded-md border border-border bg-card shadow-lg">
                                                    {collegeLookupState.isLoading ? (
                                                        <p className="px-3 py-2 text-sm text-muted-foreground">
                                                            Searching schools...
                                                        </p>
                                                    ) : collegeLookupState.error ? (
                                                        <p className="px-3 py-2 text-sm text-destructive">
                                                            {collegeLookupState.error}
                                                        </p>
                                                    ) : collegeLookupState.results.length > 0 ? (
                                                        collegeLookupState.results.map((school) => (
                                                            <button
                                                                key={school}
                                                                type="button"
                                                                onClick={() => {
                                                                    setFormState((current) => ({ ...current, collegeInput: school }));
                                                                    setCollegeLookupState((current) => ({ ...current, isOpen: false }));
                                                                }}
                                                                className="w-full px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-secondary/70"
                                                            >
                                                                {school}
                                                            </button>
                                                        ))
                                                    ) : formState.collegeInput.trim().length >= 2 ? (
                                                        <p className="px-3 py-2 text-sm text-muted-foreground">
                                                            No schools found.
                                                        </p>
                                                    ) : null}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ) : null}

                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <Button
                                        type="button"
                                        size="sm"
                                        onClick={() => void handleSaveSettings()}
                                        disabled={saveState.isSaving}
                                    >
                                        {saveState.isSaving ? (
                                            <>
                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                Saving...
                                            </>
                                        ) : (
                                            "Save changes"
                                        )}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="ml-auto"
                                        onClick={() => void signOut()}
                                    >
                                        Sign out
                                    </Button>
                                </div>
                                {saveState.error ? (
                                    <p className="text-xs font-medium text-destructive">{saveState.error}</p>
                                ) : null}
                                {saveState.success ? (
                                    <p className="text-xs font-medium text-success">{saveState.success}</p>
                                ) : null}
                            </div>
                    ) : (
                    <>
                    {displayState.bio.trim() && (
                        <p className="mb-5 max-w-2xl text-sm leading-relaxed text-foreground/80">{displayState.bio}</p>
                    )}
                    {canManageTrips || (profile.trips || []).length > 0 ? (
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                            {canManageTrips && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        onClose();
                                        onAddTrip?.();
                                    }}
                                    className="group flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border/50 bg-background text-muted-foreground transition-all duration-200 hover:border-primary/40 hover:bg-primary/5 hover:text-primary hover:shadow-sm"
                                >
                                    <Plus className="h-6 w-6" />
                                    <span className="text-sm font-medium">Add trip</span>
                                </button>
                            )}
                            {profile.trips?.map((trip) => (
                                <div
                                    key={trip.trip_id}
                                    className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/50 bg-background transition-all duration-200 hover:border-primary/30 hover:shadow-md"
                                >
                                    {notifiedTripIds?.has(trip.trip_id) && (
                                        <span className="absolute left-2 top-2 z-20 h-5 w-5 rounded-full bg-coral border-2 border-card" />
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onSelectTrip?.(trip.trip_id);
                                            onClose();
                                        }}
                                        className="text-left"
                                    >
                                        <div className="relative aspect-video overflow-hidden">
                                            <Image
                                                src={trip.thumbnail_url || DEFAULT_FALLBACK_IMAGE}
                                                alt={trip.title}
                                                fill
                                                sizes="(max-width: 640px) 100vw, 260px"
                                                className="object-cover transition-transform duration-300 group-hover:scale-105"
                                            />
                                        </div>
                                        <div className="px-3 py-2.5">
                                            <p className="truncate text-sm font-semibold text-foreground">
                                                {trip.title}
                                            </p>
                                            <p className="mt-0.5 text-xs text-muted-foreground">
                                                {[
                                                    formatTripDate(trip.date || ""),
                                                    formatTripDuration(trip.duration),
                                                    profile.user_id && trip.owner_user_id !== profile.user_id && trip.collaborators?.some((c) => c.user_id === profile.user_id) && "Collaborator",
                                                ].filter(Boolean).join(" · ")}
                                            </p>
                                        </div>
                                    </button>
                                    {canManageTrips ? (
                                        <div className="absolute right-2 top-2 z-10 flex items-center gap-1 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0">
                                            <button
                                                type="button"
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    onClose();
                                                    onEditTrip?.(trip.trip_id);
                                                }}
                                                className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm shadow-lg transition-all duration-200 hover:bg-black/75 hover:scale-105"
                                                aria-label={`Edit ${trip.title}`}
                                            >
                                                <Pencil className="h-3.5 w-3.5" />
                                            </button>
                                            {userId === trip.owner_user_id && (
                                                <button
                                                    type="button"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setTripToDelete({ id: trip.trip_id, title: trip.title });
                                                    }}
                                                    disabled={deletingTripId === trip.trip_id}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm shadow-lg transition-all duration-200 hover:bg-black/75 hover:scale-105 disabled:cursor-not-allowed disabled:opacity-70"
                                                    aria-label={`Delete ${trip.title}`}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </button>
                                            )}
                                        </div>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-sm text-muted-foreground">No trips posted yet.</p>
                    )}
                    </>
                    )}
            </Modal>

            <ConfirmDialog
                open={!!tripToDelete}
                title="Delete trip?"
                description={`"${tripToDelete?.title}" will be permanently deleted. This can't be undone.`}
                onConfirm={() => {
                    if (tripToDelete) {
                        onDeleteTrip?.(tripToDelete.id);
                        setTripToDelete(null);
                    }
                }}
                onCancel={() => setTripToDelete(null)}
            />
        </>
    );
}
