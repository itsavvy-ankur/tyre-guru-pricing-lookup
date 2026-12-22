// HTTP application: public catalogue API, admin API and static web UI.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import { SCHEMAS, search, suggest } from '../web/shared/search.js';
import { LoginThrottle, checkCredentials, createSession, verifySession } from './auth.js';
import { IAP_HEADER, createIapVerifier } from './iap.js';
import { ImportError, mapRows, planImport, readRows, templateCsv, toCsv } from './import.js';
import { harmonise } from './inventory.js';
import { KINDS, KIND_BY_PATH } from './kinds.js';
import { ConflictError } from './store.js';

const WEB_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const COOKIE = 'tg_admin';
const CSRF_HEADER = 'x-tyreguru-admin';

/** Identifies the deployed web UI, so an unattended kiosk can tell when to reload itself. */
function webFingerprint() {
  const hash = crypto.createHash('sha1');
  for (const entry of fs.readdirSync(WEB_ROOT, { recursive: true, withFileTypes: true }).sort((a, b) => (a.parentPath + a.name).localeCompare(b.parentPath + b.name))) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    hash.update(path.relative(WEB_ROOT, file)).update(fs.readFileSync(file));
  }
  return hash.digest('base64url').slice(0, 12);
}

class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    Object.assign(this, { status, code, details });
  }
}

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function list(value) {
  if (value == null) return [];
  return (Array.isArray(value) ? value : [value]).flatMap((v) => String(v).split(',')).map((v) => v.trim()).filter(Boolean);
}

function numberParam(query, name) {
  if (query[name] == null || query[name] === '') return null;
  const n = Number(query[name]);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, 'invalid_parameter', `Parameter "${name}" must be a non-negative number`);
  return n;
}

function flagParam(query, name) {
  const v = query[name];
  if (v == null || v === '' || v === 'false' || v === '0') return false;
  if (v === 'true' || v === '1') return true;
  throw new HttpError(400, 'invalid_parameter', `Parameter "${name}" must be true or false`);
}

function parseSearchQuery(q, kindId = 'tyre') {
  const schema = SCHEMAS[kindId];
  const sort = q.sort ?? schema.defaultSort;
  if (!Object.hasOwn(schema.sorts, sort)) throw new HttpError(400, 'invalid_parameter', `Parameter "sort" must be one of: ${Object.keys(schema.sorts).join(', ')}`);
  const filters = {};
  for (const { key } of schema.facets) {
    const values = list(q[key]);
    if (values.length) filters[key] = values;
  }
  return {
    q: typeof q.q === 'string' ? q.q.slice(0, 200) : '',
    filters,
    priceMin: numberParam(q, 'priceMin'),
    priceMax: numberParam(q, 'priceMax'),
    inStock: flagParam(q, 'inStock'),
    runFlat: flagParam(q, 'runFlat'),
    sort,
  };
}

export function createApp({ repository, config, verifyIap }) {
  const app = express();
  app.disable('x-powered-by');
  // Cloud Run puts exactly one proxy in front of the container.
  if (config.production) app.set('trust proxy', 1);
  const throttle = new LoginThrottle();
  const appId = webFingerprint();

  app.use((req, res, next) => {
    res.set(SECURITY_HEADERS);
    if (config.production) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.use(compression());

  // Behind Identity-Aware Proxy every request carries a signed statement of who the visitor is.
  // Checking it here as well means a misconfigured, publicly reachable service still serves nothing.
  const iap = config.authMode === 'iap';
  if (iap) {
    verifyIap ??= createIapVerifier({ audience: config.iapAudience });

    app.use(async (req, res, next) => {
      req.visitor = await verifyIap(req.headers[IAP_HEADER]);
      next(req.visitor ? undefined : new HttpError(401, 'unauthenticated', 'Sign in with your Google account to continue'));
    });
  }

  // ---- Public API -------------------------------------------------------

  const api = express.Router();
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-cache');
    next();
  });

  api.get('/health', async (req, res) => {
    const { all, version } = await repository.get();
    res.json({ status: 'ok', tyres: all.tyre.length, alloys: all.alloy.length, services: all.service.length, version });
  });

  api.get('/catalogue', async (req, res) => {
    const inv = await repository.get();
    const etag = `"${crypto.createHash('sha1').update(`${inv.version}|${appId}|${JSON.stringify(config.display)}`).digest('base64url')}"`;
    res.set('ETag', etag);
    if (req.headers['if-none-match'] === etag) return res.status(304).end();
    res.json({
      version: inv.version, updatedAt: inv.updatedAt, app: appId, display: config.display,
      items: inv.public.tyre, alloys: inv.public.alloy, services: inv.public.service,
    });
  });

  // GET /api/tyres, /api/alloys and /api/services: the same search, one per catalogue.
  for (const kind of Object.values(KINDS)) {
    api.get(`/${kind.path}`, async (req, res) => {
      const query = parseSearchQuery(req.query, kind.id);
      const pageSize = Math.min(numberParam(req.query, 'pageSize') ?? 24, 200) || 24;
      const page = Math.max(1, Math.floor(numberParam(req.query, 'page') ?? 1));
      const inv = await repository.get();
      const result = search(inv.public[kind.id], query, kind.id);
      res.json({
        version: inv.version,
        total: result.total,
        page,
        pageSize,
        items: result.items.slice((page - 1) * pageSize, page * pageSize),
        facets: Object.fromEntries(SCHEMAS[kind.id].facets.filter((f) => !f.hidden).map((f) => [f.key, result.facets[f.key]])),
        priceRange: result.priceRange,
        ...(kind.id === 'service' ? {} : { inStockCount: result.inStockCount }),
        ...(kind.id === 'tyre' ? { runFlatCount: result.runFlatCount } : {}),
      });
    });
  }

  api.get('/suggest', async (req, res) => {
    const kindId = req.query.kind ?? 'tyre';
    if (!Object.hasOwn(KINDS, kindId)) throw new HttpError(400, 'invalid_parameter', `Parameter "kind" must be one of: ${Object.keys(KINDS).join(', ')}`);
    const query = parseSearchQuery({ ...req.query, q: '' }, kindId);
    const inv = await repository.get();
    const text = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : '';
    res.json({ suggestions: suggest(inv.public[kindId], text, query, 10, kindId) });
  });

  // ---- Admin API --------------------------------------------------------

  const admin = express.Router();
  admin.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Browsers cannot attach a custom header cross-site without a CORS preflight, which is never granted.
    if (!['GET', 'HEAD'].includes(req.method) && req.headers[CSRF_HEADER] !== '1') {
      return next(new HttpError(403, 'forbidden', 'Request did not come from the admin interface'));
    }
    next();
  });
  admin.use(express.json({ limit: '100kb' }));

  if (iap) {
    // Google has already signed the visitor in; only listed admins may manage the inventory.
    admin.use((req, res, next) => {
      const { email } = req.visitor;
      if (!config.adminEmails.has(email)) {
        return next(new HttpError(403, 'not_admin', `${email} is not an inventory admin. Ask the showroom owner to add this account.`));
      }
      req.admin = { username: email, expiresAt: null };
      next();
    });
  } else {
    const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: config.production, path: '/api/admin' };

    admin.post('/login', async (req, res) => {
      const key = req.ip ?? 'unknown';
      const wait = throttle.retryAfter(key);
      if (wait) {
        res.set('Retry-After', String(wait));
        throw new HttpError(429, 'too_many_attempts', `Too many failed sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`);
      }
      const username = await checkCredentials(config.adminUsers, req.body?.username, req.body?.password);
      if (!username) {
        throttle.fail(key);
        throw new HttpError(401, 'invalid_credentials', 'Incorrect username or password');
      }
      throttle.succeed(key);
      res.cookie(COOKIE, createSession(username, config.sessionSecret, config.sessionTtlMs), { ...cookieOptions, maxAge: config.sessionTtlMs });
      res.json({ username });
    });

    admin.post('/logout', (req, res) => {
      res.clearCookie(COOKIE, cookieOptions);
      res.json({ ok: true });
    });

    admin.use((req, res, next) => {
      const session = verifySession(readCookie(req, COOKIE), config.sessionSecret);
      // A session for an account that has since been removed from ADMIN_USERS is no longer valid.
      if (!session || !config.adminUsers.has(session.username)) return next(new HttpError(401, 'unauthenticated', 'Sign in to continue'));
      req.admin = session;
      next();
    });
  }

  admin.get('/session', (req, res) => {
    res.json({ username: req.admin.username, expiresAt: req.admin.expiresAt, authMode: config.authMode, display: config.display });
  });

  // Everything below is addressed per catalogue: /api/admin/tyres, /alloys or /services.
  admin.param('kind', (req, res, next, path) => {
    req.kind = KIND_BY_PATH[path];
    next(req.kind ? undefined : new HttpError(404, 'not_found', 'No such API operation'));
  });

  admin.get('/:kind', async (req, res) => {
    const inv = await repository.get({ fresh: true });
    res.json({ version: inv.version, updatedAt: inv.updatedAt, items: inv.all[req.kind.id] });
  });

  function validated(kind, body, existing) {
    const { record, errors } = kind.normalize(body ?? {});
    if (errors.length) throw new HttpError(422, 'validation_failed', errors[0].message, errors);
    return harmonise([record], existing, kind.harmonise)[0];
  }

  const stamp = (record, req) => ({ ...record, updatedAt: new Date().toISOString(), updatedBy: req.admin.username });

  admin.post('/:kind', async (req, res) => {
    const { kind } = req;
    let created;
    await repository.mutate(kind, (items) => {
      const record = validated(kind, req.body, items);
      if (items.some((t) => t.sku === record.sku)) throw new HttpError(409, 'duplicate_sku', `A ${kind.noun} with SKU ${record.sku} already exists`);
      created = stamp(record, req);
      return [...items, created];
    }, req.admin.username);
    res.status(201).json(created);
  });

  admin.put('/:kind/:sku', async (req, res) => {
    const { kind } = req;
    const sku = req.params.sku.toUpperCase();
    let updated;
    await repository.mutate(kind, (items) => {
      const index = items.findIndex((t) => t.sku === sku);
      if (index < 0) throw new HttpError(404, 'not_found', `No ${kind.noun} with SKU ${sku}`);
      updated = stamp(validated(kind, { ...req.body, sku }, items.toSpliced(index, 1)), req);
      return items.with(index, updated);
    }, req.admin.username);
    res.json(updated);
  });

  admin.delete('/:kind/:sku', async (req, res) => {
    const { kind } = req;
    const sku = req.params.sku.toUpperCase();
    await repository.mutate(kind, (items) => {
      if (!items.some((t) => t.sku === sku)) throw new HttpError(404, 'not_found', `No ${kind.noun} with SKU ${sku}`);
      return items.filter((t) => t.sku !== sku);
    }, req.admin.username);
    res.status(204).end();
  });

  admin.post('/:kind/import', express.raw({ type: () => true, limit: '5mb' }), async (req, res) => {
    const { kind } = req;
    const mode = req.query.mode ?? 'merge';
    const dryRun = flagParam(req.query, 'dryRun');
    const confirmRemove = numberParam(req.query, 'confirmRemove');
    let mapped;
    try {
      if (mode !== 'merge' && mode !== 'replace') throw new ImportError('Mode must be "merge" or "replace"');
      mapped = mapRows(await readRows(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)), kind);
    } catch (err) {
      if (err instanceof ImportError) throw new HttpError(400, 'invalid_file', err.message);
      throw err;
    }
    const options = { mode, user: req.admin.username, kind };

    if (dryRun) {
      const { all } = await repository.get({ fresh: true });
      const { summary, errors } = planImport(all[kind.id], mapped, options);
      return res.json({ applied: false, mode, summary, errors });
    }

    let outcome;
    await repository.mutate(kind, (items) => {
      const plan = planImport(items, mapped, options);
      if (plan.errors.length) {
        throw new HttpError(422, 'import_rejected', `${plan.errors.length} problem(s) found. Nothing was changed.`, { summary: plan.summary, errors: plan.errors });
      }
      if (plan.summary.removed > 0 && confirmRemove !== plan.summary.removed) {
        throw new HttpError(409, 'confirmation_required', `This upload would remove ${plan.summary.removed} ${kind.noun}(s). Preview it again and confirm.`, { summary: plan.summary });
      }
      outcome = plan.summary;
      return plan.items;
    }, req.admin.username);
    res.json({ applied: true, mode, summary: outcome, errors: [] });
  });

  admin.get('/:kind/export.csv', async (req, res) => {
    const { all } = await repository.get({ fresh: true });
    res.attachment(`${req.kind.path}-${new Date().toISOString().slice(0, 10)}.csv`).type('text/csv').send(toCsv(all[req.kind.id], req.kind));
  });

  admin.get('/:kind/template.csv', (req, res) => {
    res.attachment(`${req.kind.path}-template.csv`).type('text/csv').send(templateCsv(req.kind));
  });

  api.use('/admin', admin);
  api.use((req, res, next) => next(new HttpError(404, 'not_found', 'No such API operation')));
  app.use('/api', api);

  // ---- Static web UI ----------------------------------------------------

  app.use(
    express.static(WEB_ROOT, {
      extensions: ['html'],
      setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
    }),
  );
  app.use((req, res) => res.status(404).type('text/plain').send('Not found'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ConflictError) err = new HttpError(409, 'conflict', 'The inventory was changed by someone else at the same time. Please try again.');
    if (err.type === 'entity.too.large') err = new HttpError(413, 'too_large', 'The file is too large (limit 5 MB)');
    if (err.type === 'entity.parse.failed') err = new HttpError(400, 'invalid_json', 'Request body is not valid JSON');
    if (!(err instanceof HttpError)) {
      console.error(err);
      err = new HttpError(500, 'internal_error', 'Something went wrong');
    }
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  });

  /**
   * Loads what the first requests will need (the inventory, and Google's signing keys behind IAP)
   * so a visitor to a freshly started instance does not wait for them. Never throws.
   */
  app.locals.warmUp = () => Promise.allSettled([repository.get(), verifyIap?.prefetch?.()]);

  return app;
}
