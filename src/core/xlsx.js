// Minimal .xlsx reader with no dependencies.
// An .xlsx file is a zip of XML parts. This reads the zip's central directory, inflates the parts
// it needs with the browser's DecompressionStream, and turns the first (or a chosen) worksheet
// into rows of cell values. Numbers stay numbers; shared and inline strings become text.
// Cells formatted as dates or times are converted to text clock times ("hh:mm:ss") when the
// number format says they are times, so time columns survive the trip.

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readZip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  // end of central directory record: search backwards for its signature
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not an .xlsx file (no zip directory found). Older .xls files need saving as .xlsx or CSV.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = {};
  const td = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries[name] = { method, csize, local };
    p += 46 + nlen + xlen + clen;
  }
  return {
    names: Object.keys(entries),
    async text(name) {
      const e = entries[name];
      if (!e) return null;
      const ln = dv.getUint16(e.local + 26, true), lx = dv.getUint16(e.local + 28, true);
      const start = e.local + 30 + ln + lx;
      const data = u8.subarray(start, start + e.csize);
      const raw = e.method === 0 ? data : e.method === 8 ? await inflateRaw(data) : null;
      if (!raw) throw new Error('This .xlsx uses a compression method the reader does not support.');
      return td.decode(raw);
    },
  };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e] ?? m));
}
function textOf(xml) {
  // concatenate all <t> runs (rich text has several)
  let out = '';
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return unescapeXml(out);
}

function colIndex(ref) {
  const letters = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// built-in number formats that are dates or times (ECMA-376 18.8.30)
const BUILTIN_TIME = new Set([18, 19, 20, 21, 45, 46, 47]);
const BUILTIN_DATE = new Set([14, 15, 16, 17, 22]);

function fmtClock(serial) {
  const secs = Math.round((serial - Math.floor(serial)) * 86400 * 1000) / 1000;
  const days = Math.floor(serial);
  const h = Math.floor(secs / 3600) + (days > 0 && days < 2 ? days * 24 : 0); // [h]:mm style durations under 2 days
  const m = Math.floor((secs % 3600) / 60), s = secs % 60;
  const pad = v => String(Math.floor(v)).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}${s % 1 ? (s % 1).toFixed(3).slice(1) : ''}`;
}

/** Returns { sheets: [names], rows: [[...]] } for the requested sheet (default: first). */
export async function readXlsx(arrayBuffer, sheetIndex = 0) {
  const zip = readZip(arrayBuffer);
  const wb = await zip.text('xl/workbook.xml');
  if (!wb) throw new Error('This file is not an Excel workbook.');
  const sheets = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]*)"/g)].map(m => ({ name: unescapeXml(m[1]), rid: m[2] }));
  const rels = (await zip.text('xl/_rels/workbook.xml.rels')) || '';
  const target = {};
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = (m[1].match(/Id="([^"]*)"/) || [])[1], t = (m[1].match(/Target="([^"]*)"/) || [])[1];
    if (id && t) target[id] = t.replace(/^\/?xl\//, '').replace(/^\//, '');
  }
  const pick = sheets[sheetIndex] || sheets[0];
  if (!pick) throw new Error('The workbook has no sheets.');
  const path = 'xl/' + (target[pick.rid] || `worksheets/sheet${sheetIndex + 1}.xml`);
  const xml = await zip.text(path);
  if (!xml) throw new Error(`Could not read the sheet "${pick.name}".`);

  const sstXml = await zip.text('xl/sharedStrings.xml');
  const sst = sstXml ? [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1])) : [];

  // which cell styles are dates/times
  const stylesXml = (await zip.text('xl/styles.xml')) || '';
  const customFmt = {};
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) customFmt[m[1]] = unescapeXml(m[2]);
  const xfBlock = (stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || '';
  const styleKind = [...xfBlock.matchAll(/<xf\b([^>]*?)\/?>/g)].map(m => {
    const id = +((m[1].match(/numFmtId="(\d+)"/) || [])[1] || 0);
    if (BUILTIN_TIME.has(id)) return 'time';
    if (BUILTIN_DATE.has(id)) return 'date';
    const code = (customFmt[id] || '').replace(/"[^"]*"|\[[^\]]*\]/g, m2 => (/^\[h+\]$/i.test(m2) ? 'h' : ''));
    if (/[hs]/i.test(code) && !/[dy]/i.test(code)) return 'time';
    if (/[dy]/i.test(code) && /[hs]/i.test(code)) return 'time';
    if (/[dy]/i.test(code)) return 'date';
    return null;
  });

  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rIdx = +((rm[1].match(/\br="(\d+)"/) || [])[1] || rows.length + 1) - 1;
    const row = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], inner = cm[2] || '';
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const ci = ref ? colIndex(ref) : row.length;
      const t = (attrs.match(/\bt="(\w+)"/) || [])[1];
      const s = +((attrs.match(/\bs="(\d+)"/) || [])[1] || 0);
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = null;
      if (t === 's') val = sst[+v] ?? '';
      else if (t === 'inlineStr') val = textOf(inner);
      else if (t === 'str' || t === 'e') val = v != null ? unescapeXml(v) : '';
      else if (t === 'b') val = v === '1';
      else if (v != null) {
        const num = Number(v);
        val = styleKind[s] === 'time' ? fmtClock(num) : num;
      }
      row[ci] = val;
    }
    rows[rIdx] = row;
  }
  // fill holes so every row is a dense array
  const width = Math.max(0, ...rows.filter(Boolean).map(r => r.length));
  const dense = rows.filter(Boolean).map(r => Array.from({ length: width }, (_, i) => (r[i] == null ? '' : r[i])));
  return { sheets: sheets.map(s => s.name), sheet: pick.name, rows: dense };
}
