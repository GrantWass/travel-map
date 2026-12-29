import { useCallback, useEffect, useRef, useState } from "react";

import { createTripComment, getLikedTripIds, getTripComments, likeTrip, unlikeTrip } from "@/lib/api-client";
import type { Trip } from "@/lib/api-types";
import { useTripMapStore } from "@/stores/trip-map-store";

interface UseTripEngagementParams {
  selectedTrip: Trip | null;
  userId: number | null;
  upsertTrip: (trip: Trip) => void;
  onRequireCommentAuth: () => void;
  onRequireLikeAuth: () => void;
}

interface UseTripEngagementResult {
  isCommentSubmitting: boolean;
  commentError: string | null;
  isLikeSubmitting: boolean;
  likeError: string | null;
  isTripLiked: (tripId: number) => boolean;
  handleCreateComment: (body: string) => Promise<void>;
  handleToggleTripLike: () => Promise<void>;
}

export function useTripEngagement({
  selectedTrip,
  userId,
  upsertTrip,
  onRequireCommentAuth,
  onRequireLikeAuth,
}: UseTripEngagementParams): UseTripEngagementResult {
  const [isCommentSubmitting, setIsCommentSubmitting] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [likedTripIds, setLikedTripIds] = useState<Set<number>>(new Set());
  const [isLikeSubmitting, setIsLikeSubmitting] = useState(false);
  const [likeError, setLikeError] = useState<string | null>(null);

  useEffect(() => {
    setCommentError(null);
    setLikeError(null);
    setIsLikeSubmitting(false);
  }, [selectedTrip?.trip_id]);

  // Remember what this person liked before.
  useEffect(() => {
    setLikedTripIds(new Set());
    if (userId === null) return;
    let active = true;
    getLikedTripIds()
      // Keep a like made while this was loading.
      .then((ids) => { if (active) setLikedTripIds((current) => new Set([...ids, ...current])); })
      .catch(() => { /* Hearts start empty; liking twice still counts once. */ });
    return () => { active = false; };
  }, [userId]);

  // Reads the store when it runs: a slow response must not undo a like or comment made meanwhile.
  const applyTripPatch = useCallback((tripId: number, patch: (trip: Trip) => Partial<Trip>) => {
    const { trips, selectedTrip: openTrip } = useTripMapStore.getState();
    const trip = trips.find((item) => item.trip_id === tripId) ?? (openTrip?.trip_id === tripId ? openTrip : null);
    if (trip) upsertTrip({ ...trip, ...patch(trip) });
  }, [upsertTrip]);

  // Comments load with the trip, and again when you come back to the tab.
  const tripId = selectedTrip?.trip_id ?? null;
  const commentsVersion = useRef(0);
  useEffect(() => {
    if (tripId === null) return;
    let active = true;
    const loadComments = async () => {
      const version = commentsVersion.current;
      try {
        const comments = await getTripComments(tripId);
        // A comment posted while this was loading isn't in the response.
        if (!active || version !== commentsVersion.current) return;
        const { trips, selectedTrip: openTrip } = useTripMapStore.getState();
        const known = (trips.find((trip) => trip.trip_id === tripId) ?? openTrip)?.comments ?? [];
        // Nothing new: leave the trip alone, so the map doesn't redraw its pins.
        if (JSON.stringify(known) !== JSON.stringify(comments)) applyTripPatch(tripId, () => ({ comments }));
        setCommentError(null);
      } catch {
        if (active) setCommentError("Could not load the latest comments.");
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void loadComments(); };
    void loadComments();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [tripId, applyTripPatch]);

  const handleCreateComment = useCallback(async (body: string) => {
    if (!selectedTrip) {
      return;
    }
    if (userId === null) {
      onRequireCommentAuth();
      return;
    }

    setIsCommentSubmitting(true);
    setCommentError(null);
    try {
      const createdComment = await createTripComment(selectedTrip.trip_id, body);
      commentsVersion.current += 1;
      applyTripPatch(selectedTrip.trip_id, (trip) => ({ comments: [createdComment, ...(trip.comments ?? [])] }));
    } catch {
      setCommentError("Could not post comment right now.");
    } finally {
      setIsCommentSubmitting(false);
    }
  }, [applyTripPatch, onRequireCommentAuth, selectedTrip, userId]);

  const handleToggleTripLike = useCallback(async () => {
    if (!selectedTrip) {
      return;
    }

    if (userId === null) {
      onRequireLikeAuth();
      return;
    }

    const tripId = selectedTrip.trip_id;
    const previouslyLiked = likedTripIds.has(tripId);
    const previousLikeCount = selectedTrip.like_count ?? 0;
    const optimisticLikeCount = Math.max(previousLikeCount + (previouslyLiked ? -1 : 1), 0);

    setLikeError(null);
    setIsLikeSubmitting(true);
    setLikedTripIds((current) => {
      const next = new Set(current);
      if (previouslyLiked) {
        next.delete(tripId);
      } else {
        next.add(tripId);
      }
      return next;
    });
    applyTripPatch(tripId, () => ({ like_count: optimisticLikeCount }));

    try {
      const result = previouslyLiked ? await unlikeTrip(tripId) : await likeTrip(tripId);
      applyTripPatch(tripId, () => ({ like_count: result.like_count }));
    } catch {
      setLikedTripIds((current) => {
        const next = new Set(current);
        if (previouslyLiked) {
          next.add(tripId);
        } else {
          next.delete(tripId);
        }
        return next;
      });
      applyTripPatch(tripId, () => ({ like_count: previousLikeCount }));
      setLikeError("Could not update likes right now.");
    } finally {
      setIsLikeSubmitting(false);
    }
  }, [applyTripPatch, likedTripIds, onRequireLikeAuth, selectedTrip, userId]);

  return {
    isCommentSubmitting,
    commentError,
    isLikeSubmitting,
    likeError,
    isTripLiked: (tripId: number) => likedTripIds.has(tripId),
    handleCreateComment,
    handleToggleTripLike,
  };
}
