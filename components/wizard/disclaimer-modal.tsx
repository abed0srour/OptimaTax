"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The estimation notice. On a first visit it can only be dismissed with
 * "I agree" (`required`); when reopened from the footer it can also be closed
 * with Esc, the backdrop, or the close button.
 */
export function DisclaimerModal({
  open,
  required,
  onAgree,
  onClose,
}: {
  open: boolean;
  required: boolean;
  onAgree: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !required) onClose();
      }}
    >
      <DialogContent
        showCloseButton={!required}
        onInteractOutside={(event) => required && event.preventDefault()}
        onEscapeKeyDown={(event) => required && event.preventDefault()}
        className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto p-5 sm:max-w-md sm:p-6"
      >
        <DialogHeader className="gap-1.5">
          <DialogTitle className="font-display text-2xl leading-tight font-normal">
            Before you continue
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed">
            OptimaTax gives educational estimates, not tax advice.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-3 text-sm leading-relaxed text-muted-foreground">
          <li className="flex gap-2.5">
            <span aria-hidden className="mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-note" />
            <span>
              Results are <strong className="font-medium text-foreground">educational estimates</strong>{" "}
              of the potential U.S. federal and state tax impact of charitable
              contributions to 501(c)(3) organizations. They are not legal, tax,
              or financial advice and do not create an advisory relationship.
            </span>
          </li>
          <li className="flex gap-2.5">
            <span aria-hidden className="mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-note" />
            <span>
              Estimates depend on your filing status, IRS and state rules, your
              individual tax circumstances, and synced or fallback tax-rate data.
              Please{" "}
              <strong className="font-medium text-foreground">
                consult a qualified tax professional
              </strong>{" "}
              before making decisions.
            </span>
          </li>
        </ul>

        <Button
          type="button"
          autoFocus
          onClick={onAgree}
          className="h-12 w-full rounded-full px-5 text-[0.95rem] sm:h-11"
        >
          I agree
        </Button>
      </DialogContent>
    </Dialog>
  );
}
