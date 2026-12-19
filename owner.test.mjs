import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createDemo } from './demo.mjs';
import { createOwnerStore, ownerRoutes } from './owner.mjs';

test('owner bootstrap, sign-in, persistence and logout', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'fv-owner-'));
  const path = join(folder, 'owner.sqlite');
  let store = createOwnerStore(path);
  let server;
  try {
    const start = async () => {
      const handler = ownerRoutes(store, (title, body) => title + body);
      server = createDemo({ownerHandler: handler}).listen(0, '127.0.0.1');
      await once(server, 'listening');
      return 'http://127.0.0.1:' + server.address().port;
    };
    let base = await start();
    const post = (path, fields, headers = {}) => fetch(base + path, {
      method: 'POST', body: fields instanceof FormData ? fields : new URLSearchParams(fields), redirect: 'manual',
      headers: {Origin: base, ...headers},
    });
    const credentials = {username: 'owner', password: 'synthetic-test-password'};
    assert.match(await (await fetch(base + '/admin')).text(), /Set up owner/);
    assert.equal((await post('/admin/setup', {...credentials, code: store.setupToken}, {Origin: 'https://other.invalid'})).status, 403);
    assert.equal((await post('/admin/setup', {...credentials, code: 'wrong'})).status, 401);
    const setup = await post('/admin/setup', {...credentials, code: store.setupToken});
    assert.equal(setup.status, 303);
    const cookie = setup.headers.get('set-cookie').split(';')[0];
    assert.match(setup.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    assert.match(await (await fetch(base + '/admin', {headers: {Cookie: cookie}})).text(), /Owner signed in/);
    assert.equal((await post('/admin/setup', {...credentials, code: store.setupToken})).status, 409);
    const profile = {name: 'Example & Co.', primary: '#32205d', header: '#24234d', supportEmail: 'help@example.invalid'};
    assert.equal((await post('/admin/branding', profile)).status, 403);
    assert.equal((await post('/admin/branding', profile, {Cookie: cookie, Origin: 'https://other.invalid'})).status, 403);
    assert.equal((await post('/admin/branding', {...profile, primary: '#ffffff'}, {Cookie: cookie})).status, 400);
    assert.equal(store.getBrand(), null);
    assert.equal((await post('/admin/branding', profile, {Cookie: cookie})).status, 303);
    assert.equal(store.getBrand().name, profile.name);
    assert.match(await (await fetch(base)).text(), /Example &amp; Co\./);
    assert.equal((await fetch(base + '/admin/brand.json')).status, 403);
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAADG0lEQVR4AQEQA+/8AGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gABlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYAAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAAGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gABlNYBlNYBlNYBlNYD///////////////////////////////9lNYBlNYBlNYBlNYAAZTWAZTWAZTWAZTWA////////////////////////////////ZTWAZTWAZTWAZTWAAGU1gGU1gGU1gGU1gP///////////////////////////////2U1gGU1gGU1gGU1gABlNYBlNYBlNYBlNYD///////////////////////////////9lNYBlNYBlNYBlNYAAZTWAZTWAZTWAZTWA////////////////////////////////ZTWAZTWAZTWAZTWAAGU1gGU1gGU1gGU1gP///////////////////////////////2U1gGU1gGU1gGU1gABlNYBlNYBlNYBlNYD///////////////////////////////9lNYBlNYBlNYBlNYAAZTWAZTWAZTWAZTWA////////////////////////////////ZTWAZTWAZTWAZTWAAGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gABlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYBlNYAAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAZTWAAGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gGU1gMjoktB8Pe5zAAAAAElFTkSuQmCC';
    const upload = (file, removeLogo = false) => {
      const fields = new FormData();
      for (const [key, value] of Object.entries(profile)) fields.set(key, value);
      if (file) fields.set('logoFile', file, 'logo.png');
      if (removeLogo) fields.set('removeLogo', 'on');
      return post('/admin/branding', fields, {Cookie: cookie});
    };
    const logo = new Blob([Buffer.from(png.split(',')[1], 'base64')], {type: 'image/png'});
    assert.equal((await upload(new Blob(['invalid'], {type: 'image/png'}))).status, 400);
    assert.equal(store.getBrand().logo, '');
    assert.equal((await upload(logo)).status, 303);
    assert.equal(store.getBrand().logo, png);
    assert.equal(store.getBrand().favicon, png);
    assert.equal((await upload()).status, 303);
    assert.equal(store.getBrand().logo, png);
    assert.equal((await upload(logo, true)).status, 400);
    const exported = await fetch(base + '/admin/brand.json', {headers: {Cookie: cookie}});
    const saved = await exported.json();
    assert.equal(saved.name, profile.name);
    assert.equal(saved.logo, png);
    await new Promise(resolve => server.close(resolve));
    store.close();
    store = createOwnerStore(path);
    assert.equal(store.setupToken, null);
    base = await start();
    assert.equal(store.getBrand().name, profile.name);
    assert.equal(store.getBrand().logo, png);
    assert.equal((await upload(null, true)).status, 303);
    assert.equal(store.getBrand().logo, '');
    assert.equal(store.getBrand().favicon, '');
    assert.match(await (await fetch(base + '/admin')).text(), /Owner sign-in/);
    assert.match(await (await fetch(base + '/admin', {headers: {Cookie: cookie}})).text(), /Owner signed in/);
    assert.equal((await post('/admin/login', {...credentials, password: 'wrong'})).status, 401);
    assert.equal((await post('/admin/logout', {}, {Cookie: cookie})).status, 303);
    assert.match(await (await fetch(base + '/admin', {headers: {Cookie: cookie}})).text(), /Owner sign-in/);
    assert.equal((await post('/admin/login', credentials)).status, 303);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    store.close();
    await rm(folder, {recursive: true, force: true});
  }
});
