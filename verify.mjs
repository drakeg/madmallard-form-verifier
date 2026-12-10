import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';
import { createDemo } from './demo.mjs';

import { brand, escapeHtml } from './brand.mjs';

const evidence = new URL('./evidence/', import.meta.url);
await mkdir(evidence, {recursive: true});
const server = createDemo().listen(0, '127.0.0.1');
let browser;
try {
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH});
  const rows = [];
  const layout = await browser.newPage();
  try {
    for (const width of [390, 768, 1024, 1440]) {
      await layout.setViewportSize({width, height: 900});
      await layout.goto(base);
      assert.equal(await layout.locator('header a').textContent(), brand.name);
      assert.equal(await layout.locator('header img').count(), brand.logo ? 1 : 0);
      if (brand.logo) assert.ok(await layout.locator('header img').evaluate(image => image.complete && image.naturalWidth > 0));
      assert.equal(await layout.locator('link[rel=icon]').count(), brand.favicon ? 1 : 0);
      if (brand.favicon) assert.equal(await layout.locator('link[rel=icon]').getAttribute('href'), brand.favicon);
      assert.equal(await layout.locator('footer a').count(), brand.supportEmail ? 1 : 0);
      if (brand.supportEmail) assert.equal(await layout.locator('footer a').getAttribute('href'), 'mailto:' + brand.supportEmail);
      assert.equal(await layout.title(), 'Quote form demo | ' + brand.name);
      assert.equal(await layout.locator('header').evaluate(el => getComputedStyle(el).backgroundColor),
        'rgb(' + brand.header.slice(1).match(/../g).map(c => parseInt(c, 16)).join(', ') + ')');
      assert.equal(await layout.evaluate(() => document.documentElement.scrollWidth), width);
      await layout.keyboard.press('Tab');
      assert.equal(await layout.locator('header a').evaluate(link => link.matches(':focus-visible')), true);
      await layout.keyboard.press('Tab');
      assert.equal(await layout.locator('#test-id').evaluate(input => input.matches(':focus-visible')), true);
    }
  } finally {
    await layout.close();
  }
  for (const [name, mode, profile] of [
    ['desktop', 'deliver', {viewport: {width: 1280, height: 800}}],
    ['mobile', 'drop', devices['Pixel 7']],
    ['invalid', null, {}],
  ]) {
    const id = randomUUID();
    const context = await browser.newContext(profile);
    try {
      const page = await context.newPage();
      await page.goto(base);
      const input = page.getByLabel('Test ID', {exact: true});
      if (mode) {
        await input.fill(id);
        await page.getByLabel('Delivery simulation').selectOption(mode);
      } else {
        await input.clear();
      }
      const posts = [];
      page.on('request', request => {
        if (request.method() === 'POST') posts.push(request.url());
      });
      await page.getByRole('button', {name: 'Request quote'}).click();
      if (mode) {
        await page.getByRole('heading', {name: 'Thank you'}).waitFor();
        assert.deepEqual(posts, [base + '/submit']);
      } else {
        assert.equal(await input.evaluate(element => element.validity.valueMissing), true);
        assert.deepEqual(posts, []);
        assert.equal(page.url(), base + '/');
      }
      await page.screenshot({path: new URL(name + '.png', evidence).pathname});
      if (mode) {
        const receiptLink = page.getByRole('link', {name: 'Check this receipt'});
        assert.equal(await receiptLink.getAttribute('href'), '/receipt?id=' + id);
        const [response] = await Promise.all([
          page.waitForResponse(base + '/receipt?id=' + id),
          receiptLink.click(),
        ]);
        await page.getByText(mode === 'deliver' ? 'Delivery confirmed' : 'Delivery unverified', {exact: true}).waitFor();
        assert.equal(response.status(), mode === 'deliver' ? 200 : 404);
        if (mode === 'deliver') assert.equal(await page.locator('code').textContent(), id);
        await page.screenshot({path: new URL(name + '-receipt.png', evidence).pathname});
      }
      const receipt = mode === 'deliver' ? 'Confirmed in demo receipt store' : mode ? 'Unverified' : 'Not applicable';
      rows.push({
        name, id: mode ? id : '—',
        observation: mode ? 'Thank you shown' : 'Missing field blocked submission',
        receipt,
        images: mode ? [name + '.png', name + '-receipt.png'] : [name + '.png'],
      });
    } finally {
      await context.close();
    }
  }
  const lookup = await browser.newPage();
  try {
    for (const [id, status, label] of [
      [rows[0].id, 200, 'Delivery confirmed'],
      [rows[1].id, 404, 'Delivery unverified'],
      [randomUUID(), 404, 'Delivery unverified'],
    ]) {
      await lookup.goto(base);
      await lookup.getByLabel('Look up test ID', {exact: true}).fill(id);
      const [response] = await Promise.all([
        lookup.waitForResponse(base + '/receipt?id=' + id),
        lookup.getByRole('button', {name: 'Check receipt'}).click(),
      ]);
      assert.equal(response.status(), status);
      await lookup.getByText(label, {exact: true}).waitFor();
      if (status === 200) assert.equal(await lookup.locator('code').textContent(), id);
    }
  } finally {
    await lookup.close();
  }
  const note = 'The mobile case deliberately suppresses delivery. In a pilot, check routing, provider logs and CRM ingestion with the agency, then confirm the retest ID at the destination.';
  await writeFile(new URL('report.md', evidence), [
    '# Synthetic quote form verification',
    '', escapeHtml(brand.name).replace(/[`*_\[\]\\]/g, character => '&#' + character.charCodeAt(0) + ';'),
    '', '| Case | Test ID | Browser evidence | Delivery | Screenshots |',
    '| --- | --- | --- | --- | --- |', ...rows.map(({name, id, observation, receipt, images}) =>
      `| ${name} | ${id} | ${observation} | ${receipt} | ${images.map((file, index) => `[${index ? 'Receipt' : 'Browser'}](${file})`).join(' · ')} |`), '',
    note,
    ...(brand.supportEmail ? ['', 'Support: ' + escapeHtml(brand.supportEmail)] : []),
    '',
  ].join('\n'));
  const sections = await Promise.all(rows.map(async ({name, id, observation, receipt, images}) => {
    const figures = await Promise.all(images.map(async (file, index) => {
      const caption = index ? 'Receipt lookup' : 'Browser result';
      const bytes = await readFile(new URL(file, evidence));
      return `<figure><img alt="${name} ${caption.toLowerCase()}" src="data:image/png;base64,${bytes.toString('base64')}"><figcaption>${caption}</figcaption></figure>`;
    }));
    return `<section><h2>${name}</h2><dl><dt>Test ID</dt><dd><code>${id}</code></dd><dt>Browser observation</dt><dd>${observation}</dd><dt>Delivery</dt><dd>${receipt}</dd></dl><div class="evidence">${figures.join('')}</div></section>`;
  }));
  const htmlReport = new URL('report.html', evidence);
  await writeFile(htmlReport, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Synthetic quote form verification | ${escapeHtml(brand.name)}</title>
<style>
body{max-width:68rem;margin:2rem auto;padding:0 1rem;color:#102f35;font:1rem/1.5 system-ui,sans-serif}
h1,h2{font-family:Georgia,serif} h2{text-transform:capitalize}
section{border-top:1px solid #ccd8d8;margin:1.5rem 0;padding-top:.5rem}
dt{font-weight:700} dd{margin:0 0 .5rem;overflow-wrap:anywhere}
.evidence{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))}
figure{margin:0;break-inside:avoid} img{display:block;max-width:100%;max-height:25rem;border:1px solid #ccd8d8}
 .brand-logo{display:inline-block;max-width:7rem;max-height:3rem;vertical-align:middle;border:0;margin-right:.65rem}
figcaption{margin-top:.3rem} @media print{body{margin:0;padding:0}section{break-inside:avoid}}
</style>
</head>
<body><main><p style="font-weight:700;color:${brand.primary}">${brand.logo ? `<img class="brand-logo" src="${brand.logo}" alt="">` : '' }${escapeHtml(brand.name)}</p><h1>Synthetic quote form verification</h1>
<p>These results show delivery behavior in the demo receipt store.</p>
<p>Generated <time datetime="${new Date().toISOString()}">${new Date().toUTCString()}</time></p>
${sections.join('')}
<h2>Follow-up</h2><p>${note}</p>
${brand.supportEmail ? `<p>Support: ${escapeHtml(brand.supportEmail)}</p>` : ''}
</main></body></html>`);
  const reportPage = await browser.newPage();
  try {
    await reportPage.goto(htmlReport.href);
    assert.equal(await reportPage.locator('section').count(), 3);
    assert.equal(await reportPage.title(), 'Synthetic quote form verification | ' + brand.name);
    assert.equal(await reportPage.locator('main > p').first().textContent(), brand.name);
    const decoded = await reportPage.locator('figure img').evaluateAll(images =>
      images.filter(image => image.complete && image.naturalWidth > 0).length);
    assert.equal(decoded, 5);
    assert.equal(await reportPage.locator('.brand-logo').count(), brand.logo ? 1 : 0);
    if (brand.logo) assert.ok(await reportPage.locator('.brand-logo').evaluate(image => image.complete && image.naturalWidth > 0));
    if (brand.supportEmail) assert.ok((await reportPage.locator('main').textContent()).includes(brand.supportEmail));
    const pdf = await reportPage.pdf({
      path: new URL('report.pdf', evidence).pathname,
      format: 'A4',
      margin: {top: '12mm', right: '12mm', bottom: '12mm', left: '12mm'},
    });
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
  } finally {
    await reportPage.close();
  }
  console.log('Passed desktop, mobile, and missing-field browser cases. See evidence/report.pdf, evidence/report.html, or evidence/report.md.');
} finally {
  await browser?.close();
  server.close();
}
