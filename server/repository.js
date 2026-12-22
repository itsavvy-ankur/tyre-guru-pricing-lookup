// Cached, conflict-safe access to the inventory document, which holds one list per catalogue kind.

import { KINDS } from './kinds.js';
import { ConflictError } from './store.js';

export const SCHEMA_VERSION = 2;

const kinds = Object.values(KINDS);

export class Repository {
  #store;
  #ttl;
  #cache = null; // { version, updatedAt, all: { tyre, alloy, service }, public: { tyre, alloy, service } }
  #checkedAt = 0;
  #refreshing = null;
  #queue = Promise.resolve();

  constructor(store, { cacheTtlMs = 30_000 } = {}) {
    this.#store = store;
    this.#ttl = cacheTtlMs;
  }

  #adopt(doc, version) {
    const all = {};
    const shown = {};
    for (const kind of kinds) {
      all[kind.id] = doc?.[kind.collection] ?? [];
      shown[kind.id] = all[kind.id].filter((r) => r.active).map(kind.toPublic);
    }
    this.#cache = { version, updatedAt: doc?.updatedAt ?? null, all, public: shown };
    this.#checkedAt = Date.now();
    return this.#cache;
  }

  async #refresh() {
    if (this.#cache && (await this.#store.version()) === this.#cache.version) {
      this.#checkedAt = Date.now();
      return this.#cache;
    }
    const { doc, version } = await this.#store.read();
    return this.#adopt(doc, version);
  }

  /** Current inventory, at most `cacheTtlMs` stale. Pass fresh=true to revalidate now. */
  async get({ fresh = false } = {}) {
    if (this.#cache && !fresh && Date.now() - this.#checkedAt < this.#ttl) return this.#cache;
    const joined = this.#refreshing !== null;
    this.#refreshing ??= this.#refresh().finally(() => (this.#refreshing = null));
    try {
      return await this.#refreshing;
    } catch (err) {
      // A load started earlier (for example the start-up warm-up, which Cloud Run may starve of CPU
      // until its time limits run out) must not fail a request that only joined it: try once afresh.
      if (!joined) throw err;
      return this.get({ fresh });
    }
  }

  /**
   * Applies `fn(records) -> nextRecords` to the latest list of one kind and saves the document,
   * leaving the other kinds untouched. If another writer got in first, the change is re-applied
   * to their result. `fn` may throw to abort; it may run more than once.
   */
  mutate(kind, fn, user) {
    const run = async () => {
      for (let attempt = 0; ; attempt++) {
        const { doc, version } = await this.#store.read();
        const next = {
          ...Object.fromEntries(kinds.map((k) => [k.collection, doc?.[k.collection] ?? []])),
          [kind.collection]: await fn(doc?.[kind.collection] ?? []),
          schemaVersion: SCHEMA_VERSION,
          updatedAt: new Date().toISOString(),
          updatedBy: user ?? null,
        };
        try {
          return this.#adopt(next, await this.#store.write(next, version));
        } catch (err) {
          if (!(err instanceof ConflictError) || attempt >= 2) throw err;
        }
      }
    };
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => {});
    return result;
  }
}
