// SPDX-License-Identifier: MIT
// Read a backup file piece by piece, so a big backup (tens of megabytes of
// stored articles) never has to be one string, or one parsed object, in memory.
//
// A backup is one JSON object: {"format":…, "version":…, "state":{…}, "content":{"<post id>":"<html>", …}}.
// scanBackup() reads the file in chunks and calls
//   onField(key, value)  for every top-level field except "content" (parsed normally), and
//   onContent(id, html)  once for every entry of "content", as soon as it has been read.
// Either callback may return a promise; reading waits for it. A callback can throw
// STOP to end reading early (used to peek at the header and blog count).
// Any JSON layout works (the phone writes it compactly, the computer with spaces).

export const STOP = Symbol('stop reading');

export async function scanBackup(blob, { onField = () => {}, onContent = () => {}, chunkBytes = 1 << 20 } = {}) {
  const decoder = new TextDecoder('utf-8');
  let offset = 0;              // bytes of the file read so far
  let buf = '';                // decoded text not yet consumed
  let pos = 0;                 // position in buf
  let ended = false;
  // Read the file in one pass where possible. On Android, reading a picked file
  // again and again in slices can fail half-way ("could not be read … permission").
  const reader = typeof blob.stream === 'function' ? blob.stream().getReader() : null;
  let pending = null;           // bytes from the file not yet decoded

  async function more() {
    if (ended) return false;
    if (pos > 0) { buf = buf.slice(pos); pos = 0; }
    let bytes = null;
    if (reader) {
      if (!pending?.length) { const r = await reader.read(); pending = r.done ? null : r.value; }
      if (pending) { bytes = pending.subarray(0, chunkBytes); pending = pending.subarray(bytes.length); }
    } else if (offset < blob.size) {
      bytes = new Uint8Array(await blob.slice(offset, offset + chunkBytes).arrayBuffer());
    }
    if (!bytes) {
      buf += decoder.decode();  // flush
      ended = true;
      return false;
    }
    offset += bytes.length;
    buf += decoder.decode(bytes, { stream: true });
    return true;
  }
  const fail = what => { throw new Error(`that file isn’t a complete mighty_feed backup (${what})`); };
  async function peek() {
    for (;;) {
      while (pos < buf.length && ' \t\r\n'.includes(buf[pos])) pos++;
      if (pos < buf.length) return buf[pos];
      if (!(await more())) return '';
    }
  }
  async function expect(ch) {
    if ((await peek()) !== ch) fail(`expected “${ch}”`);
    pos++;
  }
  // The raw text of one JSON string, quotes included. Long strings are collected
  // in parts, because the buffer is trimmed as more of the file is read.
  async function rawString() {
    if ((await peek()) !== '"') fail('expected a string');
    const parts = [];
    let start = pos; pos++;
    for (;;) {
      if (pos >= buf.length) {
        parts.push(buf.slice(start, pos)); start = 0;
        if (!(await more())) fail('the file ends inside a string');
        continue;
      }
      const c = buf[pos];
      if (c === '\\') {
        if (pos + 1 >= buf.length) {
          parts.push(buf.slice(start, pos)); start = 0;
          if (!(await more())) fail('the file ends inside a string');
          continue;
        }
        pos += 2;
      } else if (c === '"') {
        pos++;
        parts.push(buf.slice(start, pos));
        return parts.join('');
      } else pos++;
    }
  }
  // The raw text of any JSON value (object, array, string, number, true, false, null).
  async function rawValue() {
    const c = await peek();
    if (c === '"') return rawString();
    if (c !== '{' && c !== '[') {
      const parts = [];
      for (;;) {
        const start = pos;
        while (pos < buf.length && !',}] \t\r\n'.includes(buf[pos])) pos++;
        parts.push(buf.slice(start, pos));
        if (pos < buf.length || !(await more())) break;
      }
      return parts.join('');
    }
    const parts = [];
    let start = pos, depth = 0;
    for (;;) {
      if (pos >= buf.length) {
        parts.push(buf.slice(start, pos)); start = 0;
        if (!(await more())) fail('the file ends too early');
        continue;
      }
      const ch = buf[pos];
      if (ch === '"') {
        parts.push(buf.slice(start, pos));
        parts.push(await rawString());
        start = pos;
        continue;
      }
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        depth--;
        if (depth === 0) { pos++; parts.push(buf.slice(start, pos)); return parts.join(''); }
      }
      pos++;
    }
  }
  const parse = raw => { try { return JSON.parse(raw); } catch { return fail('damaged data'); } };

  try {
    await expect('{');
    if ((await peek()) === '}') return;
    for (;;) {
      const key = parse(await rawString());
      await expect(':');
      if (key === 'content' && (await peek()) === '{') {
        pos++;
        if ((await peek()) !== '}') {
          for (;;) {
            const id = parse(await rawString());
            await expect(':');
            const value = parse(await rawValue());
            await onContent(id, value);
            const next = await peek();
            if (next === ',') { pos++; continue; }
            if (next === '}') break;
            fail('expected “,” or “}”');
          }
        }
        pos++;
      } else {
        await onField(key, parse(await rawValue()));
      }
      const next = await peek();
      if (next === ',') { pos++; continue; }
      if (next === '}') return;
      fail('expected “,” or “}”');
    }
  } catch (e) {
    if (e === STOP) return;
    throw e;
  } finally {
    if (reader && !ended) reader.cancel().catch(() => {});
  }
}
