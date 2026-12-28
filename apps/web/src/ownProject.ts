/**
 * The visitor's own project. There are no accounts: the first transcript
 * someone pastes creates a project, and its id is remembered in this browser.
 */

import type { Id } from "@meetai/core";
import { useSyncExternalStore } from "react";
import { createProject } from "./api.ts";

const KEY = "meetai.project";
const listeners = new Set<() => void>();

/** Storage can be switched off in the browser; the project then lasts until the page is closed. */
let current: Id | null = null;
try {
  current = localStorage.getItem(KEY);
} catch {}

function remember(id: Id | null): void {
  current = id;
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {}
  for (const listener of listeners) listener();
}

export const ensureOwnProject = async (): Promise<Id> => {
  if (!current) remember((await createProject({ name: "My meetings", members: [] })).id);
  return current!;
};

/** The server no longer knows it. */
export const forgetOwnProject = () => remember(null);

export const useOwnProject = (): Id | null =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );
