/** `place.ts` tied to the browser: the current place as a hook, and links that change it without loading the page again. */

import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { hrefFor, parsePlace, type Place } from "./place.ts";

const read = () => parsePlace(location.pathname, location.hash);
/** A new object on every visit, so following the same citation twice scrolls to it twice. */
let current = read();
const listeners = new Set<() => void>();

function changed(): void {
  current = read();
  for (const listener of listeners) listener();
}
window.addEventListener("popstate", changed);

export function go(place: Place, { replace = false } = {}): void {
  history[replace ? "replaceState" : "pushState"](null, "", hrefFor(place));
  changed();
}

export function usePlace(): Place {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );
}

export function PlaceLink({ to, onClick, ...rest }: { to: Place } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    // Leave "open in a new tab" and the like to the browser.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(to);
  };
  return <a {...rest} href={hrefFor(to)} onClick={follow} />;
}
