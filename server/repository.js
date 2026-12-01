// Cached, conflict-safe access to the inventory document.

import { toPublic } from './inventory.js';
import { ConflictError } from './store.js';

export const SCHEMA_VERSION = 1;

export class Repository {
  #store;
  #ttl;
  #cache = null; // { items, version, updatedAt, publicItems }
  #checkedAt = 0;
  #refreshing = null;
  #queue = Promise.resolve();

  constructor(store, { cacheTtlMs = 30_000 } = {}) {
    this.#store = store;
    this.#ttl = cacheTtlMs;
  }

  #adopt(doc, version) {
    const items = doc?.items ?? [];
    this.#cache = {
      items,
      version,
      updatedAt: doc?.updatedAt ?? null,
      publicItems: items.filter((t) => t.active).map(toPublic),
    };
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
    this.#refreshing ??= this.#refresh().finally(() => (this.#refreshing = null));
    return this.#refreshing;
  }

  /**
   * Applies `fn(items) -> nextItems` to the latest inventory and saves it.
   * If another writer got in first, the change is re-applied to their result.
   * `fn` may throw to abort; it may run more than once.
   */
  mutate(fn, user) {
    const run = async () => {
      for (let attempt = 0; ; attempt++) {
        const { doc, version } = await this.#store.read();
        const items = await fn(doc?.items ?? []);
        const next = { schemaVersion: SCHEMA_VERSION, updatedAt: new Date().toISOString(), updatedBy: user ?? null, items };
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
