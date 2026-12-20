'use strict';
// Attachment reader. No packages: zlib + hand-written parsers.
// text/code/CSV/JSON, PDF (text streams + embedded JPEG pages), DOCX, XLSX, PPTX, images.
const zlib = require('zlib');
const path = require('path');
const { tokenize } = require('./memory');

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;     // base64 must stay under the 4 MB API limit
const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

function sniffImage(buf) {
    if (buf.length > 12 && buf.readUInt32BE(0) === 0x89504e47) return 'image/png';
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
    if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    if (buf.length > 6 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
    return null;
}

function looksBinary(buf) {
    const n = Math.min(buf.length, 4000);
    let bad = 0;
    for (let i = 0; i < n; i++) { const c = buf[i]; if (c === 0) return true; if (c < 7 || (c > 13 && c < 32)) bad++; }
    return n > 0 && bad / n > 0.1;
}

const decodeEntities = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');

// ---- ZIP (docx / xlsx / pptx) ------------------------------------------------------
function readZip(buf) {
    let i = buf.length - 22;
    const lowest = Math.max(0, buf.length - 65557);
    for (; i >= lowest; i--) if (buf.readUInt32LE(i) === 0x06054b50) break;
    if (i < lowest) throw new Error('Not a valid zip/Office file.');
    const count = buf.readUInt16LE(i + 10);
    let p = buf.readUInt32LE(i + 16);
    const entries = {};
    for (let n = 0; n < count; n++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) break;
        const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commLen = buf.readUInt16LE(p + 32);
        entries[buf.toString('utf8', p + 46, p + 46 + nameLen)] = { method: buf.readUInt16LE(p + 10), csize: buf.readUInt32LE(p + 20), usize: buf.readUInt32LE(p + 24), lho: buf.readUInt32LE(p + 42) };
        p += 46 + nameLen + extraLen + commLen;
    }
    const read = name => {
        const e = entries[name];
        if (!e) return null;
        if (e.usize > 40 * 1024 * 1024) throw new Error('Zip entry too large.');
        const start = e.lho + 30 + buf.readUInt16LE(e.lho + 26) + buf.readUInt16LE(e.lho + 28);
        const data = buf.subarray(start, start + e.csize);
        return e.method === 0 ? data : zlib.inflateRawSync(data, { maxOutputLength: 40 * 1024 * 1024 });
    };
    return { names: Object.keys(entries), read };
}

function docxText(buf) {
    const zip = readZip(buf);
    const xml = zip.read('word/document.xml');
    if (!xml) throw new Error('word/document.xml missing.');
    let out = '';
    for (const m of xml.toString('utf8').matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<\/w:p>|<w:tab\/>|<w:br\/>|<\/w:tc>|<\/w:tr>/g)) {
        const tok = m[0];
        if (tok.startsWith('<w:t')) out += decodeEntities(m[1]);
        else if (tok === '</w:p>' || tok === '<w:br/>' || tok === '</w:tr>') out += '\n';
        else if (tok === '<w:tab/>') out += '\t';
        else if (tok === '</w:tc>') out += ' | ';
    }
    return out.replace(/\n{3,}/g, '\n\n').trim();
}

function xlsxText(buf, maxRows = 400) {
    const zip = readZip(buf);
    const shared = [];
    const ss = zip.read('xl/sharedStrings.xml');
    if (ss) for (const si of ss.toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(decodeEntities([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
    const names = [];
    const wb = zip.read('xl/workbook.xml');
    if (wb) for (const m of wb.toString('utf8').matchAll(/<sheet\s[^>]*name="([^"]*)"/g)) names.push(decodeEntities(m[1]));
    const sheets = zip.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/(\d+)\.xml/)[1]) - parseInt(b.match(/(\d+)\.xml/)[1]));
    const out = [];
    sheets.forEach((name, si) => {
        out.push(`## Sheet: ${names[si] || 'Sheet' + (si + 1)}`);
        let rows = 0;
        for (const row of zip.read(name).toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
            if (rows++ >= maxRows) { out.push('...[more rows not shown]'); break; }
            const cells = [];
            for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
                const attrs = c[1], inner = c[2] || '';
                const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1] || '';
                const col = ref.split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
                let val = '';
                const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
                if (/t="s"/.test(attrs)) val = shared[+v] ?? '';
                else if (/t="inlineStr"/.test(attrs)) val = decodeEntities([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
                else val = v == null ? '' : decodeEntities(v);
                if (col >= 0) { while (cells.length < col) cells.push(''); cells[col] = val; } else cells.push(val);
            }
            out.push(cells.join('\t'));
        }
    });
    return out.join('\n');
}

function pptxText(buf) {
    const zip = readZip(buf);
    const slides = zip.names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/(\d+)\.xml/)[1]) - parseInt(b.match(/(\d+)\.xml/)[1]));
    return slides.map((n, i) => `## Slide ${i + 1}\n` + [...zip.read(n).toString('utf8').matchAll(/<a:t>([\s\S]*?)<\/a:t>|<\/a:p>/g)].map(m => (m[1] !== undefined ? decodeEntities(m[1]) : '\n')).join('').replace(/\n{2,}/g, '\n').trim()).join('\n\n');
}

// ---- PDF ---------------------------------------------------------------------------
function parseCMap(text, map) {
    const hexToStr = h => { let s = ''; for (let i = 0; i < h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return s; };
    for (const blk of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1], 16), hexToStr(m[2].padStart(4, '0')));
    for (const blk of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
        for (const m of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
            const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
            if (hi - lo > 5000) continue;
            if (m[3]) { const base = parseInt(m[3], 16); for (let c = lo; c <= hi; c++) map.set(c, String.fromCharCode(base + c - lo)); }
            else if (m[4]) { [...m[4].matchAll(/<([0-9a-fA-F]+)>/g)].forEach((x, i) => map.set(lo + i, hexToStr(x[1].padStart(4, '0')))); }
        }
    }
}

function pdfStrings(content, cmap) {
    let out = '';
    const dec = bytes => {
        if (cmap.size && bytes.length % 2 === 0 && [...bytes].some(b => b === 0)) { let s = ''; for (let i = 0; i < bytes.length; i += 2) s += cmap.get(bytes[i] * 256 + bytes[i + 1]) ?? ''; return s; }
        if (cmap.size) { let s = ''; for (const b of bytes) s += cmap.get(b) ?? String.fromCharCode(b); return s; }
        return Buffer.from(bytes).toString('latin1');
    };
    const re = /\((?:\\[\s\S]|[^\\()])*\)|<([0-9a-fA-F\s]+)>|\[|\]|T\*|ET|\bT[dD]\b|-?\d*\.?\d+(?=\s*\]?\s*(?:[\[(<]|TJ|Tj))|TJ|Tj/g;
    const lit = s => {
        const bytes = [];
        for (let i = 1; i < s.length - 1; i++) {
            let c = s[i];
            if (c === '\\') {
                c = s[++i];
                if (/[0-7]/.test(c)) { let o = c; while (o.length < 3 && /[0-7]/.test(s[i + 1])) o += s[++i]; bytes.push(parseInt(o, 8) & 255); }
                else bytes.push(({ n: 10, r: 13, t: 9, b: 8, f: 12 })[c] ?? c.charCodeAt(0));
            } else bytes.push(c.charCodeAt(0) & 255);
        }
        return bytes;
    };
    let m, inArray = false;
    while ((m = re.exec(content))) {
        const t = m[0];
        if (t[0] === '(') out += dec(lit(t));
        else if (t[0] === '<' && m[1] !== undefined) { const h = m[1].replace(/\s+/g, ''); const b = []; for (let i = 0; i + 1 < h.length; i += 2) b.push(parseInt(h.slice(i, i + 2), 16)); out += dec(b); }
        else if (t === '[') inArray = true;
        else if (t === ']') inArray = false;
        else if (t === 'T*' || t === 'ET' || t === 'Td' || t === 'TD') { if (!out.endsWith('\n')) out += '\n'; }
        else if (inArray && /^-?\d*\.?\d+$/.test(t) && parseFloat(t) < -200) out += ' ';
    }
    return out;
}

function pdfExtract(buf) {
    const latin = buf.toString('latin1');
    const cmap = new Map();
    const contents = [];
    const jpegs = [];
    let pos = 0, guard = 0;
    while (guard++ < 20000) {
        const s = latin.indexOf('stream', pos);
        if (s < 0) break;
        if (latin.startsWith('endstream', s - 3)) { pos = s + 6; continue; }
        let ds = s + 6;
        if (latin[ds] === '\r') ds++;
        if (latin[ds] === '\n') ds++;
        const end = latin.indexOf('endstream', ds);
        if (end < 0) break;
        const dict = latin.slice(Math.max(0, latin.lastIndexOf('obj', s)), s);
        pos = end + 9;
        let data = buf.subarray(ds, end);
        if (/\/Subtype\s*\/Image/.test(dict)) {
            if (/\/DCTDecode/.test(dict) && !/\/FlateDecode/.test(dict) && data.length > 2000 && data[0] === 0xff && data[1] === 0xd8) jpegs.push(Buffer.from(data));
            continue;
        }
        if (/\/(ObjStm|XRef|FontFile\d?|Metadata)\b/.test(dict)) continue;
        if (/\/FlateDecode/.test(dict)) { try { data = zlib.inflateSync(data, { maxOutputLength: 30 * 1024 * 1024 }); } catch { continue; } }
        const txt = data.toString('latin1');
        if (/beginbfchar|beginbfrange/.test(txt)) { parseCMap(txt, cmap); continue; }
        if (/\bBT\b/.test(txt) && /\bET\b/.test(txt)) contents.push(txt);
    }
    const text = contents.map(c => pdfStrings(c, cmap)).join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const printable = (text.match(/[\p{L}\p{N}\s.,;:!?()'"%$@#&\-\/+=*]/gu) || []).length;
    const quality = text.length ? printable / text.length : 0;
    return { text, quality, jpegs, pages: (latin.match(/\/Type\s*\/Page\b/g) || []).length };
}

// ---- CSV -----------------------------------------------------------------------------
function parseCsv(text, delim) {
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
        else if (c === '"') q = true;
        else if (c === delim) { row.push(cell); cell = ''; }
        else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
        else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
}

function csvSummary(text, ext) {
    const first = text.split(/\r?\n/, 1)[0] || '';
    const delim = ext === 'tsv' || (first.split('\t').length > first.split(',').length) ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
    const rows = parseCsv(text.replace(/^\uFEFF/, ''), delim).filter(r => r.length > 1 || (r[0] || '').trim() !== '');
    if (!rows.length) return { summary: 'Empty CSV.', rows: 0 };
    const header = rows[0], body = rows.slice(1);
    const lines = [`CSV: ${body.length} data rows, ${header.length} columns (delimiter ${JSON.stringify(delim)})`];
    header.forEach((h, c) => {
        const vals = body.map(r => (r[c] ?? '').trim());
        const empty = vals.filter(v => v === '').length;
        const nonEmpty = vals.filter(v => v !== '');
        const nums = nonEmpty.map(Number).filter(Number.isFinite);
        const distinct = new Set(nonEmpty).size;
        let d = `- ${h || '(blank)'}: ${empty} empty, ${distinct} distinct`;
        if (nonEmpty.length && nums.length === nonEmpty.length) d += `, numeric min=${Math.min(...nums)} max=${Math.max(...nums)}`;
        else d += `, e.g. ${[...new Set(nonEmpty)].slice(0, 3).map(v => JSON.stringify(v.slice(0, 30))).join(', ')}`;
        lines.push(d);
    });
    const seen = new Set();
    let dups = 0;
    for (const r of body) { const k = r.map(x => x.trim()).join('\u0001'); if (seen.has(k)) dups++; else seen.add(k); }
    lines.push(`Exact duplicate rows: ${dups}`);
    return { summary: lines.join('\n'), rows: body.length };
}

// ---- relevance selection for big text -------------------------------------------------
function selectRelevant(text, query, maxChars) {
    if (text.length <= maxChars) return { text, truncated: false };
    const chunks = [];
    const paras = text.split(/\n{2,}|(?<=\n)(?=\S)/);
    let cur = '';
    for (const p of paras) { if ((cur + p).length > 1500 && cur) { chunks.push(cur); cur = ''; } cur += p + '\n'; }
    if (cur) chunks.push(cur);
    const q = new Set(tokenize(query));
    const scored = chunks.map((c, i) => { const t = tokenize(c); let s = 0; for (const w of t) if (q.has(w)) s++; return { c, i, s: s / Math.sqrt(t.length || 1) + (i === 0 ? 0.5 : 0) }; });
    const keep = [];
    let used = 0;
    for (const x of scored.sort((a, b) => b.s - a.s)) { if (used + x.c.length > maxChars) continue; keep.push(x); used += x.c.length; }
    keep.sort((a, b) => a.i - b.i);
    return { text: keep.map(x => x.c).join('\n[...]\n'), truncated: true, keptChunks: keep.length, totalChunks: chunks.length };
}

// ---- main ------------------------------------------------------------------------------
// Returns { name, kind, text, images:[{mime,base64}], warnings:[], meta }
function processAttachment(name, bytes, { query = '', maxTextChars = 24000 } = {}) {
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    const ext = path.extname(name).slice(1).toLowerCase();
    const res = { name, kind: 'unknown', text: '', images: [], warnings: [], meta: { bytes: buf.length } };
    if (buf.length > MAX_BYTES) { res.warnings.push(`File is larger than ${MAX_BYTES / 1048576} MB and was not read.`); return res; }
    if (!buf.length) { res.warnings.push('File is empty.'); return res; }

    try {
        const imgMime = sniffImage(buf);
        if (imgMime || IMAGE_MIME[ext]) {
            res.kind = 'image';
            if (!imgMime) { res.warnings.push('File has an image extension but is not a valid image.'); return res; }
            if (buf.length > MAX_IMAGE_BYTES) res.warnings.push(`Image is ${(buf.length / 1048576).toFixed(1)} MB. Limit is 3 MB. It was not sent. Use a smaller screenshot.`);
            else res.images.push({ mime: imgMime, base64: buf.toString('base64') });
            return res;
        }
        let raw = null;
        if (ext === 'pdf' || buf.toString('latin1', 0, 5) === '%PDF-') {
            res.kind = 'pdf';
            const r = pdfExtract(buf);
            res.meta.pages = r.pages;
            if (r.text.length >= 20 && r.quality > 0.7) raw = r.text;
            else if (r.text.length >= 20) { raw = r.text; res.warnings.push('PDF text may be garbled (unusual font encoding). Treat it with care.'); }
            if (!raw || raw.length < 20) {
                if (r.jpegs.length) {
                    res.images = r.jpegs.filter(j => j.length <= MAX_IMAGE_BYTES).slice(0, 4).map(j => ({ mime: 'image/jpeg', base64: j.toString('base64') }));
                    res.warnings.push(`PDF has no text layer (scanned). Read ${res.images.length} embedded page image(s) with the vision model instead.`);
                } else res.warnings.push('PDF has no extractable text and no readable page images (encrypted, or drawn as vectors). Contents could not be read.');
            }
        } else if (ext === 'docx') { res.kind = 'docx'; raw = docxText(buf); }
        else if (ext === 'xlsx') { res.kind = 'xlsx'; raw = xlsxText(buf); }
        else if (ext === 'pptx') { res.kind = 'pptx'; raw = pptxText(buf); }
        else if (['doc', 'xls', 'ppt', 'odt', 'rtf', 'zip', 'exe', 'bin'].includes(ext) || looksBinary(buf)) {
            res.warnings.push(`.${ext || 'binary'} files cannot be read. Save as DOCX, XLSX, PDF, CSV or TXT.`);
            return res;
        } else {
            raw = buf.toString('utf8').replace(/^\uFEFF/, '');
            if (ext === 'csv' || ext === 'tsv') { res.kind = 'csv'; const s = csvSummary(raw, ext); res.meta.rows = s.rows; raw = s.summary + '\n\n' + raw; }
            else res.kind = ['json', 'md', 'txt', 'log', 'xml', 'yaml', 'yml', 'sql', 'toml', 'ini'].includes(ext) ? 'text' : 'code';
        }
        if (raw) {
            const sel = selectRelevant(raw, query, maxTextChars);
            res.text = sel.text;
            if (sel.truncated) res.warnings.push(`Large file: sent ${sel.keptChunks} of ${sel.totalChunks} sections most related to the request.`);
            res.meta.chars = raw.length;
        }
    } catch (e) {
        res.warnings.push(`Could not read ${name}: ${e.message}`);
    }
    return res;
}

module.exports = { processAttachment, csvSummary, selectRelevant, docxText, xlsxText, pdfExtract, sniffImage, readZip };
