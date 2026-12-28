/**
 * @meetai/memory — persistence, entity resolution, time-aware state, and
 * change/contradiction detection. Implements the store and memory interfaces
 * declared in @meetai/core; exports nothing that names a database.
 */

export {
  InMemoryProjectStore,
  InMemoryMeetingStore,
  InMemoryJobStore,
  InMemoryPropositionStore,
  propositionId,
} from "./stores.ts";
export { openPgStores, type PgStores } from "./pg-stores.ts";
export { InMemoryProjectMemory, NoopProjectMemory } from "./project-memory.ts";
export { InMemoryMemoryQueries } from "./queries.ts";
