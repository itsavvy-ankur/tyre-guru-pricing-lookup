// Inventory document storage. Every store keeps one JSON document and exposes
// optimistic concurrency through an opaque version string:
//   read()                  -> { doc | null, version }
//   version()               -> current version (cheap)
//   write(doc, expected)    -> new version, or throws ConflictError if the stored version differs

import fs from 'node:fs/promises';
import path from 'node:path';

export class ConflictError extends Error {
  constructor() {
    super('The inventory was changed by someone else');
  }
}

export const NO_VERSION = '0';

export class MemoryStore {
  #doc = null;
  #rev = 0;
  async read() {
    return { doc: this.#doc ? structuredClone(this.#doc) : null, version: String(this.#rev) };
  }
  async version() {
    return String(this.#rev);
  }
  async write(doc, expected) {
    if (String(expected) !== String(this.#rev)) throw new ConflictError();
    this.#doc = structuredClone(doc);
    return String(++this.#rev);
  }
}

/** Local JSON file. The version is a revision counter kept inside the file. */
export class FileStore {
  #file;
  #backups;
  #keep;
  #queue = Promise.resolve();

  constructor(file, { keepBackups = 20 } = {}) {
    this.#file = path.resolve(file);
    this.#backups = path.join(path.dirname(this.#file), 'backups');
    this.#keep = keepBackups;
  }

  async #load() {
    try {
      return JSON.parse(await fs.readFile(this.#file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async read() {
    const stored = await this.#load();
    if (!stored) return { doc: null, version: NO_VERSION };
    const { revision, ...doc } = stored;
    return { doc, version: String(revision) };
  }

  async version() {
    return (await this.read()).version;
  }

  write(doc, expected) {
    const run = async () => {
      const stored = await this.#load();
      const current = stored ? String(stored.revision) : NO_VERSION;
      if (String(expected) !== current) throw new ConflictError();
      await fs.mkdir(this.#backups, { recursive: true });
      if (stored) {
        await fs.copyFile(this.#file, path.join(this.#backups, `inventory-${String(stored.revision).padStart(8, '0')}.json`));
        const old = (await fs.readdir(this.#backups)).filter((f) => f.startsWith('inventory-')).sort();
        for (const f of old.slice(0, Math.max(0, old.length - this.#keep))) await fs.rm(path.join(this.#backups, f));
      }
      const revision = Number(current) + 1;
      const tmp = `${this.#file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ revision, ...doc }));
      await fs.rename(tmp, this.#file);
      return String(revision);
    };
    // Serialise writes within the process so the check and the rename cannot interleave.
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => {});
    return result;
  }
}

const METADATA_TOKEN_URL = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

/**
 * One object in a Cloud Storage bucket, through the JSON API. The version is the object's
 * generation number, and writes carry an ifGenerationMatch precondition.
 *
 * Credentials: on Cloud Run the service account token comes from the metadata server.
 * Elsewhere set GCS_ACCESS_TOKEN (e.g. from `gcloud auth print-access-token`), or
 * STORAGE_EMULATOR_HOST to talk to an emulator without credentials.
 */
export class GcsStore {
  #bucket;
  #name;
  #endpoint;
  #staticToken;
  #token = null; // { value, expiresAt }

  constructor(bucket, name = 'inventory.json', env = process.env) {
    this.#bucket = encodeURIComponent(bucket);
    this.#name = name;
    this.#endpoint = (env.STORAGE_EMULATOR_HOST ?? 'https://storage.googleapis.com').replace(/\/$/, '');
    this.#staticToken = env.STORAGE_EMULATOR_HOST ? '' : (env.GCS_ACCESS_TOKEN ?? null);
  }

  async #authorization() {
    if (this.#staticToken !== null) return this.#staticToken ? { Authorization: `Bearer ${this.#staticToken}` } : {};
    if (!this.#token || Date.now() > this.#token.expiresAt - 60_000) {
      let res;
      try {
        res = await fetch(METADATA_TOKEN_URL, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5000) });
      } catch {
        throw new Error('No Google Cloud credentials: not running on Google Cloud and GCS_ACCESS_TOKEN is not set');
      }
      if (!res.ok) throw new Error(`Metadata server refused a token (${res.status})`);
      const { access_token: value, expires_in: seconds } = await res.json();
      this.#token = { value, expiresAt: Date.now() + seconds * 1000 };
    }
    return { Authorization: `Bearer ${this.#token.value}` };
  }

  async #request(path, { method = 'GET', query = {}, body, headers = {}, allow = [] } = {}) {
    const url = `${this.#endpoint}${path}?${new URLSearchParams(query)}`;
    const res = await fetch(url, { method, body, headers: { ...headers, ...(await this.#authorization()) }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok && !allow.includes(res.status)) {
      throw new Error(`Cloud Storage ${method} failed with ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    return res;
  }

  get #objectPath() {
    return `/storage/v1/b/${this.#bucket}/o/${encodeURIComponent(this.#name)}`;
  }

  async version() {
    const res = await this.#request(this.#objectPath, { query: { fields: 'generation' }, allow: [404] });
    if (res.status === 404) return NO_VERSION;
    return String((await res.json()).generation);
  }

  async read() {
    for (let attempt = 0; ; attempt++) {
      const version = await this.version();
      if (version === NO_VERSION) return { doc: null, version };
      // Pin the download to the generation just observed so content and version always agree.
      const res = await this.#request(this.#objectPath, { query: { alt: 'media', generation: version }, allow: [404] });
      if (res.ok) return { doc: await res.json(), version };
      // That generation was replaced between the two calls: look again.
      if (attempt >= 2) throw new Error('Cloud Storage object kept changing while it was being read');
    }
  }

  async write(doc, expected) {
    const res = await this.#request(`/upload/storage/v1/b/${this.#bucket}/o`, {
      method: 'POST',
      query: { uploadType: 'media', name: this.#name, ifGenerationMatch: String(expected), fields: 'generation' },
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(doc),
      allow: [412],
    });
    if (res.status === 412) throw new ConflictError();
    return String((await res.json()).generation);
  }
}
