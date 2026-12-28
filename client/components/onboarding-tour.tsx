"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

import { markOnboardingComplete } from "@/lib/api-client";
import type { OnboardingStep } from "@/lib/onboarding-steps";

interface OnboardingTourProps {
  steps: OnboardingStep[];
  onComplete: () => void;
}

export default function OnboardingTour({ steps, onComplete }: OnboardingTourProps) {
  const [index, setIndex] = useState(0);
  const [isFinishing, setIsFinishing] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const step = steps[index];
  const selector = step.targetSelector;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => {
    function measure() {
      const targets = selector ? Array.from(document.querySelectorAll(selector)) : [];
      const target = targets
        .map((element) => element.getBoundingClientRect())
        .find((rect) => rect.width > 0 && rect.height > 0);
      setTargetRect(target ?? null);
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [selector]);

  useLayoutEffect(() => {
    titleRef.current?.focus();
  }, [index]);

  async function finish() {
    if (isFinishing) return;
    setIsFinishing(true);
    try {
      await markOnboardingComplete(steps.map(({ id }) => id));
    } catch {
      // Completion can be retried on the next visit.
    } finally {
      // Close for this visit even if the completion could not be saved.
      setDismissed(true);
      onComplete();
    }
  }

  if (dismissed) return null;

  const Icon = step.Icon;
  const isLast = index === steps.length - 1;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="tour-title"
      aria-describedby="tour-description"
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent p-0 text-foreground backdrop:bg-transparent"
      onCancel={(event) => {
        event.preventDefault();
        void finish();
      }}
    >
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
        <defs>
          <mask id="tour-spotlight">
            <rect width="100%" height="100%" fill="white" />
            {targetRect && (
              <rect x={targetRect.left - 6} y={targetRect.top - 6} width={targetRect.width + 12} height={targetRect.height + 12} rx={12} fill="black" />
            )}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(0,0,0,0.58)" mask="url(#tour-spotlight)" />
      </svg>

      <div className="relative grid size-full place-items-center overflow-y-auto p-4">
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-2xl sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Icon className="size-5" aria-hidden="true" />
            </div>
            <span className="text-xs font-medium text-muted-foreground">{index + 1} of {steps.length}</span>
          </div>
          <h2 ref={titleRef} tabIndex={-1} id="tour-title" className="text-xl font-semibold outline-none">{step.title}</h2>
          <p id="tour-description" className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.description}</p>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button type="button" disabled={isFinishing} onClick={() => void finish()} className="mr-auto rounded-full px-2 py-2 text-sm text-muted-foreground hover:underline disabled:opacity-60">
              Skip tour
            </button>
            {index > 0 && (
              <button type="button" disabled={isFinishing} onClick={() => setIndex(index - 1)} className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-2 text-sm disabled:opacity-60">
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                Back
              </button>
            )}
            <button type="button" disabled={isFinishing} onClick={() => isLast ? void finish() : setIndex(index + 1)} className="inline-flex items-center gap-1 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">
              {isLast ? (isFinishing ? "Saving…" : "Done") : "Next"}
              {!isLast && <ArrowRight className="size-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
