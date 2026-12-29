"use client";

import { Button } from "@/components/ui/button";
import Modal from "@/components/ui/modal";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Off for questions that don't remove anything. */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  destructive = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      subtitle={description}
      size="sm"
      role={destructive ? "alertdialog" : "dialog"}
      hideClose
      footer={
        <>
          <Button type="button" onClick={onCancel} variant="ghost">{cancelLabel}</Button>
          <Button type="button" onClick={onConfirm} variant={destructive ? "destructive" : "default"}>{confirmLabel}</Button>
        </>
      }
    />
  );
}
