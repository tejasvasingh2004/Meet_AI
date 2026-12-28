import type { ButtonHTMLAttributes } from "react";
import { GROUP_OF, GROUPS, type Tone } from "../text.ts";
import type { PropositionType } from "@meetai/core";

const LOOK = {
  main: "bg-carbon text-paper hover:opacity-90 disabled:opacity-50",
  quiet: "text-carbon hover:bg-carbon-wash disabled:opacity-50",
  danger: "bg-blocker text-paper hover:opacity-90 disabled:opacity-50",
};

export function Button({ look = "main", className = "", ...rest }: { look?: keyof typeof LOOK } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`rounded-md px-4 py-2 font-medium ${LOOK[look]} ${className}`} {...rest} />;
}

export function Loading({ what }: { what: string }) {
  return (
    <p role="status" className="animate-pulse text-soft motion-reduce:animate-none">
      Loading {what}…
    </p>
  );
}

/** Something did not work: what, and the way on if there is one. */
export function Problem({ error, retry }: { error: Error; retry?: () => unknown }) {
  return (
    <div role="alert" className="rounded-md border border-blocker/40 bg-paper p-4">
      <p>{error.message}</p>
      {retry && (
        <Button look="quiet" className="mt-2 -ml-4" onClick={() => void retry()}>
          Try again
        </Button>
      )}
    </div>
  );
}

const TONE: Record<Tone, string> = { decision: "text-decision", action: "text-carbon", blocker: "text-blocker", other: "text-soft" };
export const toneOf = (type: PropositionType) => TONE[GROUPS[GROUP_OF[type]].tone];

/** What kind of claim it is, in words and colour. */
export function Kind({ type }: { type: PropositionType }) {
  const { one } = GROUPS[GROUP_OF[type]];
  return <span className={`text-sm font-semibold ${toneOf(type)}`}>{one[0]!.toUpperCase() + one.slice(1)}</span>;
}
