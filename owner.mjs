import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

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
  return {hasOwner, setupToken, create, authenticate, session, valid, revoke, close: () => db.close()};
}

function readCookie(req) {
  return (req.headers.cookie || '').match(/(?:^|;\s*)fv_owner=([a-f0-9]{64})(?:;|$)/)?.[1] || '';
}

async function readForm(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export function ownerRoutes(store, page, {secureCookie = false} = {}) {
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
    if (req.method === 'GET' && url.pathname === '/admin') {
      if (store.valid(current)) return send(200, 'Owner administration', '<section class="panel result"><h2>Owner signed in</h2><p>Branding settings will be available here.</p><form method="post" action="/admin/logout"><button>Sign out</button></form></section>');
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
