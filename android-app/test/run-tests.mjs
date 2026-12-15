// SPDX-License-Identifier: MIT
// Runs the engine and device-mode tests in a real Chromium (the same engine as
// Android's WebView), against local fixture feeds. No network is used.
//   npm test            (CHROME_PATH=/path/to/chrome to choose the browser)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, '..');
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright-core'); } catch { pw = require('playwright'); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(appDir, path.startsWith('/www/') || path.startsWith('/src/') || path.startsWith('/test/') ? path : '/www' + path);
  let body;
  try { body = await readFile(file); } catch { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(body);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let failed = 0;
for (const page of ['engine.html', 'device.html']) {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  p.on('pageerror', e => errors.push(String(e)));
  p.on('dialog', d => d.accept());
  await p.goto(`${base}/test/${page}`);
  const results = await p.waitForFunction(() => globalThis.TEST_RESULTS, null, { timeout: 60000 }).then(h => h.jsonValue());
  for (const r of results) {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${page.replace('.html', '')}: ${r.name}${r.ok ? '' : '\n     ' + r.error}`);
    if (!r.ok) failed++;
  }
  for (const e of errors) { console.log('FAIL page error: ' + e); failed++; }
  await p.close();
}
await browser.close();
server.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
