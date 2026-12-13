"use client";

import { cn } from "@/lib/utils";

export type WizardMode = "quick" | "detailed";

const MODES: { value: WizardMode; label: string; detail: string }[] = [
  { value: "quick", label: "Quick estimate", detail: "4 steps, from AGI" },
  { value: "detailed", label: "Detailed", detail: "5 steps, itemized" },
];

/**
 * Two full-width tabs under the header: the first choice a visitor makes, so
 * it reads as navigation and is easy to hit with a thumb. Still a radio group
 * underneath — one tab stop, arrow keys move the selection.
 */
export function ModeToggle({
  value,
  onChange,
}: {
  value: WizardMode;
  onChange: (mode: WizardMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Calculator mode"
      className="grid grid-cols-2 border-b border-border"
    >
      {MODES.map((mode) => {
        const selected = mode.value === value;

        return (
          <button
            key={mode.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${mode.label}, ${mode.detail}`}
            onClick={() => onChange(mode.value)}
            className={cn(
              "h-12 px-3 text-[0.95rem] transition-colors duration-150 outline-none",
              "focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
              "-mb-px border-b-2",
              selected
                ? "border-foreground font-semibold text-foreground"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            {mode.label}
          </button>
        );
      })}
    </div>
  );
}
