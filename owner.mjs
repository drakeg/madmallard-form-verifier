import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

import { brand, escapeHtml, validateBrand, setBrand } from './brand.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('hex');
const equal = (a, b) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const sessionAge = 8 * 60 * 60;

export function createOwnerStore(path) {
  mkdirSync(dirname(path), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      username TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branding (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      profile TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL
    );
  `);
  const hasOwner = () => Boolean(db.prepare('SELECT id FROM owner WHERE id=1').get());
  const setupToken = hasOwner() ? null : token();
  const create = (code, username, password) => {
    if (!setupToken || hasOwner() || !equal(code, setupToken)) return false;
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username) || password.length < 12 || password.length > 128) return false;
    const salt = token();
    const result = db.prepare('INSERT OR IGNORE INTO owner VALUES (1, ?, ?, ?)').run(username, salt,
      scryptSync(password, salt, 64).toString('hex'));
    return Number(result.changes) === 1;
  };
  const authenticate = (username, password) => {
    if (password.length > 128) return false;
    const record = db.prepare('SELECT * FROM owner WHERE id=1').get();
    const computed = scryptSync(password, record?.salt || 'invalid-owner', 64).toString('hex');
    return Boolean(record && equal(computed, record.password_hash) && equal(username, record.username));
  };
  const session = () => {
    const value = token();
    const now = Math.floor(Date.now() / 1000);
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
    db.prepare('INSERT INTO sessions VALUES (?, ?)').run(hash(value), now + sessionAge);
    return value;
  };
  const valid = value => /^[a-f0-9]{64}$/.test(value) && Boolean(
    db.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires>?').get(hash(value), Math.floor(Date.now() / 1000)));
  const revoke = value => db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(value));
  const getBrand = () => {
    const row = db.prepare('SELECT profile FROM branding WHERE id=1').get();
    return row ? validateBrand(JSON.parse(row.profile)) : null;
  };
  const saveBrand = profile => {
    const validated = validateBrand(profile);
    db.prepare('INSERT INTO branding VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET profile=excluded.profile')
      .run(JSON.stringify(validated));
    return validated;
  };
  return {hasOwner, setupToken, create, authenticate, session, valid, revoke, getBrand, saveBrand, close: () => db.close()};
}

function readCookie(req) {
  return (req.headers.cookie || '').match(/(?:^|;\s*)fv_owner=([a-f0-9]{64})(?:;|$)/)?.[1] || '';
}

async function readForm(req, limit = 8192, allowMultipart = false) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  const type = req.headers['content-type'] || '';
  if (allowMultipart && /^multipart\/form-data(?:;|$)/i.test(type)) {
    return new Response(body, {headers: {'Content-Type': type}}).formData();
  }
  return new URLSearchParams(body.toString('utf8'));
}

async function imageField(fields, key, previous) {
  const upload = fields.get(key + 'File');
  const remove = fields.get('remove' + key[0].toUpperCase() + key.slice(1)) === 'on';
  if (upload instanceof File && upload.name) {
    if (remove) throw new Error('Choose either a replacement or removal for ' + key);
    if (upload.type !== 'image/png' || upload.size > 262144 || upload.size === 0) {
      throw new Error(key + ' must be a PNG of at most 256 KiB');
    }
    return 'data:image/png;base64,' + Buffer.from(await upload.arrayBuffer()).toString('base64');
  }
  if (remove) return '';
  const legacy = fields.get(key);
  if (legacy !== null) return legacy;
  return previous;
}

export function ownerRoutes(store, page, {secureCookie = false} = {}) {
  const stored = store.getBrand();
  if (stored) setBrand(stored);
  let failed = 0;
  let blockedUntil = 0;
  const cookie = (value, age) => `fv_owner=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${secureCookie ? '; Secure' : ''}`;
  const redirect = (res, path, sessionCookie) => {
    const headers = {Location: path, 'Cache-Control': 'no-store'};
    if (sessionCookie) headers['Set-Cookie'] = sessionCookie;
    res.writeHead(303, headers).end();
  };
  return async (req, res, url) => {
    if (url.pathname !== '/admin' && !url.pathname.startsWith('/admin/')) return false;
    const send = (status, title, body) => {
      res.writeHead(status, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        'Referrer-Policy': 'no-referrer'}).end(page(title, body));
      return true;
    };
    const existing = store.hasOwner();
    const current = readCookie(req);
    if (req.method === 'GET' && url.pathname === '/admin/brand.json') {
      if (!store.valid(current)) return send(403, 'Sign-in required', '<a href="/admin">Sign in</a>');
      res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="brand.json"', 'X-Content-Type-Options': 'nosniff'})
        .end(JSON.stringify(brand, null, 2) + '\n');
      return true;
    }
    const editor = () => `<section class="panel result"><h2>Owner signed in</h2>
      <form method="post" action="/admin/branding" enctype="multipart/form-data">
        <label for="brand-name">Product name</label><input id="brand-name" name="name" value="${escapeHtml(brand.name)}" required maxlength="80">
        <label for="brand-primary">Primary color</label><input id="brand-primary" name="primary" type="color" value="${brand.primary}" required>
        <label for="brand-header">Header color</label><input id="brand-header" name="header" type="color" value="${brand.header}" required>
        <label for="brand-support">Support email</label><input id="brand-support" name="supportEmail" type="email" value="${escapeHtml(brand.supportEmail)}" maxlength="254">
        <details open><summary>Logo and favicon</summary>
        <p>PNG, up to 256 KiB and 1024 × 1024 pixels. Leave blank to keep the current image.</p>
        ${brand.logo ? `<p><img src="${brand.logo}" alt="Current logo" style="max-width:8rem;max-height:4rem"></p>` : ''}
        <label for="brand-logo">Upload logo</label><input id="brand-logo" name="logoFile" type="file" accept="image/png">
        <label><input type="checkbox" name="removeLogo" style="display:inline;width:auto;min-height:auto"> Remove logo</label>
        ${brand.favicon && brand.favicon !== brand.logo ? `<p><img src="${brand.favicon}" alt="Current favicon" style="width:2rem;height:2rem;object-fit:contain"></p>` : ''}
        <label for="brand-favicon">Upload favicon (optional)</label><input id="brand-favicon" name="faviconFile" type="file" accept="image/png">
        <label><input type="checkbox" name="removeFavicon" style="display:inline;width:auto;min-height:auto"> Use logo as favicon</label></details>
        <p>Colors must have at least 4.5:1 contrast against white.</p>
        <button>Save branding</button>
      </form>
      <p><a href="/admin/brand.json">Download report branding profile</a></p>
      <form method="post" action="/admin/logout"><button>Sign out</button></form></section>`;
    if (req.method === 'GET' && url.pathname === '/admin') {
      if (store.valid(current)) return send(200, 'Owner administration', editor());
      const title = existing ? 'Owner sign-in' : 'Set up owner';
      return send(200, title, `<section class="panel result"><form method="post" action="/admin/${existing ? 'login' : 'setup'}">
        ${existing ? '' : '<label for="code">One-time setup code</label><input id="code" name="code" required autocomplete="off">'}
        <label for="username">Username</label><input id="username" name="username" required autocomplete="username" maxlength="64">
        <label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="${existing ? 'current-password' : 'new-password'}" maxlength="128" ${existing ? '' : 'minlength="12"'}>
        <button>${existing ? 'Sign in' : 'Create owner'}</button></form></section>`);
    }
    if (req.method !== 'POST') return send(404, 'Page unavailable', '');
    const origin = req.headers.origin;
    if (!origin || !['http://' + req.headers.host, 'https://' + req.headers.host].includes(origin)) {
      return send(403, 'Request rejected', '<p>Submit the form from this site.</p>');
    }
    if (url.pathname === '/admin/branding') {
      if (!store.valid(current)) return send(403, 'Sign-in required', '<a href="/admin">Sign in</a>');
      let fields;
      try {
        fields = await readForm(req, 2200000, true);
      } catch {
        return send(400, 'Invalid branding', '<p>Unable to read the uploaded form.</p>' + editor());
      }
      if (!fields) return send(413, 'Request too large', '');
      if (!store.valid(current)) return send(403, 'Sign-in required', '<a href="/admin">Sign in</a>');
      let validated;
      try {
        const previous = brand;
        const profile = Object.fromEntries(['name', 'primary', 'header', 'supportEmail']
          .map(key => [key, fields.get(key) || '']));
        profile.logo = await imageField(fields, 'logo', previous.logo);
        profile.favicon = await imageField(fields, 'favicon', previous.favicon === previous.logo ? '' : previous.favicon);
        validated = validateBrand(profile);
      } catch (error) {
        return send(400, 'Invalid branding', '<p>' + escapeHtml(error.message) + '</p>' + editor());
      }
      if (!store.valid(current)) return send(403, 'Sign-in required', '<a href="/admin">Sign in</a>');
      setBrand(store.saveBrand(validated));
      redirect(res, '/admin');
      return true;
    }
    if (url.pathname === '/admin/logout') {
      store.revoke(current);
      redirect(res, '/admin', cookie('', 0));
      return true;
    }
    if (url.pathname !== '/admin/setup' && url.pathname !== '/admin/login') return send(404, 'Page unavailable', '');
    if (url.pathname === '/admin/setup' && existing) return send(409, 'Owner already configured', '<p>Sign in using the existing owner account.</p>');
    if (Date.now() < blockedUntil) return send(429, 'Try again later', '<p>Wait one minute before another attempt.</p>');
    const fields = await readForm(req);
    if (!fields) return send(413, 'Request too large', '');
    const username = fields.get('username') || '';
    const password = fields.get('password') || '';
    const ok = url.pathname === '/admin/setup'
      ? store.create(fields.get('code') || '', username, password)
      : store.authenticate(username, password);
    if (!ok) {
      if (++failed >= 5) {
        blockedUntil = Date.now() + 60000;
        failed = 0;
      }
      return send(401, 'Sign-in failed', '<p>Check your credentials or setup code.</p><a href="/admin">Try again</a>');
    }
    failed = 0;
    redirect(res, '/admin', cookie(store.session(), sessionAge));
    return true;
  };
}
