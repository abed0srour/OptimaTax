"use client";

import { cn } from "@/lib/utils";

export interface StepMeta {
  id: string;
  /** One or two words, named beside the step count. */
  short: string;
  /** The question the step asks, shown on the sheet itself. */
  title: string;
}

/**
 * "Step 2 of 4 · Income" over one segment per step, the same on every screen
 * and every width. Steps already visited stay clickable so a wrong answer is
 * one tap away; steps ahead are inert.
 */
export function Stepper({
  steps,
  current,
  furthest,
  onJump,
}: {
  steps: StepMeta[];
  current: number;
  furthest: number;
  onJump: (index: number) => void;
}) {
  return (
    <nav aria-label="Progress">
      <p className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
        <span className="tnum font-medium text-muted-foreground">
          Step {current + 1} of {steps.length}
        </span>
        <span className="truncate font-semibold">{steps[current].short}</span>
      </p>

      <ol className="flex gap-1.5">
        {steps.map((step, index) => {
          const active = index === current;
          const reached = index <= current;
          const reachable = index <= furthest;

          return (
            <li key={step.id} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => reachable && onJump(index)}
                disabled={!reachable}
                aria-current={active ? "step" : undefined}
                aria-label={`Step ${index + 1}: ${step.short}`}
                className={cn(
                  // Tall hit area; the visible bar stays a hairline.
                  "group block w-full rounded-md py-3 outline-none",
                  "focus-visible:ring-3 focus-visible:ring-ring/50",
                  reachable ? "cursor-pointer" : "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "block h-1 rounded-full transition-colors duration-200",
                    reached ? "bg-foreground" : "bg-border",
                    reachable && !reached && "bg-foreground/25 group-hover:bg-foreground/40",
                  )}
                />
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
