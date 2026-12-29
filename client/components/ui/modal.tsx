"use client";

import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useDialogAccessibility } from "@/hooks/use-dialog-accessibility";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
};

interface ModalProps {
  open?: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  /** Names the dialog when the title alone doesn't say what it is. */
  label?: string;
  /** Shown before the title, such as an avatar. */
  leading?: ReactNode;
  /** Extra header controls. */
  actions?: ReactNode;
  footer?: ReactNode;
  /** "full" covers the screen and closes with a back arrow. */
  size?: keyof typeof SIZES | "full";
  closeLabel?: string;
  /** For questions that already have a cancel button. */
  hideClose?: boolean;
  /** Turn off where a stray click outside would lose work. */
  closeOnBackdrop?: boolean;
  role?: "dialog" | "alertdialog";
  bodyClassName?: string;
  children?: ReactNode;
}

/** The one modal: backdrop, layering, focus, Escape and header. Later modals open on top of earlier ones. */
export default function Modal({
  open = true,
  onClose,
  title,
  subtitle,
  label,
  leading,
  actions,
  footer,
  size = "md",
  closeLabel = "Close",
  hideClose = false,
  closeOnBackdrop = true,
  role = "dialog",
  bodyClassName,
  children,
}: ModalProps) {
  const id = useId();
  const dialogRef = useDialogAccessibility(open, onClose);

  if (!open || typeof document === "undefined") return null;

  const full = size === "full";
  const dialogProps = {
    ref: dialogRef,
    role,
    "aria-modal": true,
    "aria-label": label,
    "aria-labelledby": label ? undefined : `${id}-title`,
    "aria-describedby": subtitle ? `${id}-subtitle` : undefined,
  };
  const heading = (
    <>
      <h2 id={`${id}-title`} className={cn("font-semibold text-foreground", full ? "truncate text-sm" : "text-base")}>{title}</h2>
      {subtitle && <div id={`${id}-subtitle`} className={cn("text-muted-foreground", full ? "truncate text-xs" : "mt-1 text-sm leading-relaxed")}>{subtitle}</div>}
    </>
  );

  // React events bubble through portals: a click in here must not reach whatever opened it.
  return createPortal(
    full ? (
      <div
        {...dialogProps}
        onClick={(event) => event.stopPropagation()}
        className="fixed inset-0 z-[2000] flex min-w-0 flex-col overflow-hidden bg-card pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
      >
        <header className="flex flex-shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 px-3 py-2 sm:px-4">
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={closeLabel} className="rounded-full text-muted-foreground"><ArrowLeft /></Button>
          <div className="min-w-0 flex-1 sm:max-w-xs sm:flex-initial">{heading}</div>
          {actions}
        </header>
        {children}
      </div>
    ) : (
      <div className="fixed inset-0 z-[2000] flex items-center justify-center p-3 sm:p-6" onClick={(event) => event.stopPropagation()}>
        <div aria-hidden="true" className="absolute inset-0 bg-black/45 backdrop-blur-sm animate-in fade-in duration-200" onClick={closeOnBackdrop ? onClose : undefined} />
        <div
          {...dialogProps}
          className={cn("relative flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl animate-in fade-in zoom-in-95 duration-200", SIZES[size])}
        >
          <header className="flex flex-shrink-0 items-start gap-3 px-5 py-4">
            {leading}
            <div className="min-w-0 flex-1 self-center [overflow-wrap:anywhere]">{heading}</div>
            {(actions || !hideClose) && (
              <div className="-mr-1.5 flex flex-shrink-0 items-center gap-1">
                {actions}
                {!hideClose && <Button type="button" variant="ghost" size="icon-sm" onClick={onClose} aria-label={closeLabel} className="rounded-full text-muted-foreground"><X /></Button>}
              </div>
            )}
          </header>
          {children && <div className={cn("min-h-0 flex-1 overflow-y-auto", bodyClassName ?? "px-5 pb-5")}>{children}</div>}
          {footer && <footer className="flex flex-shrink-0 flex-wrap items-center justify-end gap-2 px-5 pb-4 pt-3">{footer}</footer>}
        </div>
      </div>
    ),
    document.body,
  );
}
