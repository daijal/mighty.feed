// SPDX-License-Identifier: MIT
// A tiny test runner for the browser.
const tests = [];
export const test = (name, fn) => tests.push({ name, fn });
export function eq(a, b, msg = '') {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error(`${msg} expected ${B}, got ${A}`);
}
export function ok(v, msg = 'expected true') { if (!v) throw new Error(msg); }
export async function run() {
  const results = [];
  for (const t of tests) {
    try { await t.fn(); results.push({ name: t.name, ok: true }); }
    catch (e) { results.push({ name: t.name, ok: false, error: String(e?.stack || e) }); }
  }
  window.TEST_RESULTS = results;
}
