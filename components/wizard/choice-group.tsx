"use client";

import { useId } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Choice<T extends string> {
  value: T;
  label: string;
  detail?: string;
}

/**
 * A radio group drawn as tappable rows. Bigger targets than a select, and the
 * optional detail line stays visible instead of hiding inside a dropdown.
 */
export function ChoiceGroup<T extends string>({
  label,
  value,
  choices,
  onChange,
  columns = 2,
}: {
  label: string;
  value: T;
  choices: Choice<T>[];
  onChange: (value: T) => void;
  columns?: 1 | 2;
}) {
  const legendId = useId();

  return (
    <div className="space-y-2.5">
      <p className="text-sm font-medium" id={legendId}>
        {label}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={legendId}
        className={cn("grid gap-2", columns === 2 && "sm:grid-cols-2")}
      >
        {choices.map((choice) => {
          const selected = choice.value === value;

          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(choice.value)}
              className={cn(
                "flex min-h-14 items-center gap-3.5 rounded-2xl border bg-card px-4 py-3 text-left transition-[border-color,box-shadow,transform] duration-150 ease-out outline-none active:scale-[0.99]",
                "focus-visible:ring-3 focus-visible:ring-ring/50",
                selected
                  ? "border-foreground ring-1 ring-foreground"
                  : "border-input hover:border-foreground/40",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-[1.375rem] shrink-0 items-center justify-center rounded-full border transition-colors",
                  selected
                    ? "border-foreground bg-foreground text-background"
                    : "border-input bg-card",
                )}
              >
                {selected ? <Check className="size-3.5" strokeWidth={3} /> : null}
              </span>

              <span className="grid min-w-0 gap-0.5">
                <span
                  className={cn(
                    "text-base leading-snug",
                    selected ? "font-semibold" : "font-medium",
                  )}
                >
                  {choice.label}
                </span>
                {choice.detail ? (
                  <span className="text-[0.8125rem] leading-snug text-muted-foreground">
                    {choice.detail}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
