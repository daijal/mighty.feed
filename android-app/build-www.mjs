// SPDX-License-Identifier: MIT
// Assemble the app's web files (www/) from the shared UI in ../static and the
// device-mode code in src/. No bundler: the files are copied as they are.
//   node build-www.mjs
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const statics = join(here, '..', 'static');
const www = join(here, 'www');
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));

// Strict: only the app's own scripts run; pictures may come from blogs.
const CSP = "default-src 'self'; img-src * data: blob:; media-src *; style-src 'self' 'unsafe-inline'; "
  + "script-src 'self'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

rmSync(www, { recursive: true, force: true });
mkdirSync(www);
for (const f of ['app.js', 'style.css', 'icon.svg']) cpSync(join(statics, f), join(www, f));
cpSync(join(statics, 'fonts'), join(www, 'fonts'), { recursive: true });
for (const f of ['engine.js', 'device.js', 'backupstream.js', 'device.css']) cpSync(join(here, 'src', f), join(www, f));
cpSync(join(here, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js'), join(www, 'capacitor.js'));
writeFileSync(join(www, 'build-info.js'), `export const VERSION = ${JSON.stringify(version)};\n`);

let page = readFileSync(join(statics, 'index.html'), 'utf8');
const swap = (from, to) => {
  if (!page.includes(from)) throw new Error(`index.html changed: can't find ${from}`);
  page = page.replace(from, to);
};
swap('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">\n<meta name="referrer" content="no-referrer">`);
swap('<link rel="manifest" href="/manifest.webmanifest">\n', '');
swap('<link rel="stylesheet" href="/style.css">', '<link rel="stylesheet" href="/style.css">\n<link rel="stylesheet" href="/device.css">');
swap('<script type="module" src="/app.js"></script>',
  '<script src="/capacitor.js"></script>\n<script type="module" src="/device.js"></script>\n<script type="module" src="/app.js"></script>');
writeFileSync(join(www, 'index.html'), page);
console.log(`www/ built for version ${version}`);
