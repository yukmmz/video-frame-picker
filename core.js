/* core.js — pure logic of Video Frame Picker (no DOM). Loaded by index.html as
 * a plain script (global `VFP`) and by tests/test_core.js through require().
 *
 * Ported from the Python GUI (video-frame-picker-gui/frame_picker.py). The CSV
 * format is the same byte for byte, so a CSV written by either tool can be
 * resumed by the other.
 */
(function (global) {
'use strict';

var DEFAULT_STEP = 1;          // frames advanced per press by default
var FAST_MULTIPLIER = 3;       // shift+direction moves this many times the step
var MAX_STEP = 100000;         // upper bound for a typed step (runaway guard)
var MIN_N = 1, MAX_N = 9;      // keys reach slots 1..9
var MIN_FAST = 1, MAX_FAST = 100;
var DEFAULT_EXTS = ['mp4', 'mov', 'avi', 'mkv', 'm4v', 'webm'];
var CSV_NAME = 'frame_timing.csv';

/* Marker colors, cycled by slot number (the Python version's BGR list, as CSS). */
var SLOT_COLORS = ['#00ff00', '#ffa500', '#00ffff', '#ff00ff', '#ffff00',
                   '#0080ff', '#ff0080', '#ff8000', '#c8c8c8'];

function slotColor(n) { return SLOT_COLORS[(n - 1) % SLOT_COLORS.length]; }

/* ------------------------------------------------------------ annotation */

/** One video's record: N numbered frame picks, or excluded from the analysis. `stash` keeps
 *  picks hidden by lowering N (slot -> frame) so raising N restores them.
 *  The stash lives in memory only; it is never written to the CSV. */
function makeAnnotation(filename, fps, num) {
  var frames = [];
  for (var i = 0; i < num; i++) frames.push(null);
  return { filename: filename, fps: fps, num: num, frames: frames, excluded: false, stash: {} };
}

/** 'EXCLUDED' / 'OK' (all slots recorded) / '' (incomplete). */
function status(a) {
  if (a.excluded) return 'EXCLUDED';
  for (var i = 0; i < a.frames.length; i++) if (a.frames[i] === null) return '';
  return 'OK';
}

/** Slot numbers (1-based) not yet recorded. */
function pending(a) {
  var out = [];
  for (var i = 0; i < a.frames.length; i++) if (a.frames[i] === null) out.push(i + 1);
  return out;
}

function setSlot(a, n, frame) {
  a.frames[n - 1] = frame;
  delete a.stash[n];   // the live value is authoritative
  a.excluded = false;
}

function clearSlot(a, n) {
  a.frames[n - 1] = null;
  delete a.stash[n];   // an explicit clear must not come back on a later N increase
}

/** Excluding clears every pick, hidden ones included; pressing again brings the video back. */
function toggleExclude(a) {
  a.excluded = !a.excluded;
  if (a.excluded) {
    for (var i = 0; i < a.frames.length; i++) a.frames[i] = null;
    a.stash = {};
  }
  return a.excluded;
}

/** Change how many slots are active (see makeAnnotation for the stash). */
function resize(a, newNum) {
  var cur = a.frames.length, i, slot;
  if (newNum < cur) {
    for (i = newNum; i < cur; i++) {
      slot = i + 1;
      if (a.frames[i] !== null) a.stash[slot] = a.frames[i];
      else delete a.stash[slot];   // an empty slot stays empty if restored
    }
    a.frames = a.frames.slice(0, newNum);
  } else if (newNum > cur) {
    for (i = cur; i < newNum; i++) {
      slot = i + 1;
      if (Object.prototype.hasOwnProperty.call(a.stash, slot)) {
        a.frames.push(a.stash[slot]);
        delete a.stash[slot];
      } else {
        a.frames.push(null);
      }
    }
  }
  a.num = newNum;
}

function resizeAll(anns, newNum) {
  for (var i = 0; i < anns.length; i++) resize(anns[i], newNum);
}

/** Highest 1-based slot holding data across all videos, live or stashed (0 if none). */
function maxRecordedSlot(anns) {
  var m = 0;
  for (var i = 0; i < anns.length; i++) {
    var a = anns[i];
    for (var j = 0; j < a.frames.length; j++) if (a.frames[j] !== null) m = Math.max(m, j + 1);
    for (var k in a.stash) {
      if (Object.prototype.hasOwnProperty.call(a.stash, k)) m = Math.max(m, parseInt(k, 10));
    }
  }
  return m;
}

function doneCount(anns) {
  var c = 0;
  for (var i = 0; i < anns.length; i++) if (status(anns[i])) c++;   // OK or EXCLUDED
  return c;
}

/** Index of the first unprocessed video (0 if all are done). */
function firstPendingIndex(anns) {
  for (var i = 0; i < anns.length; i++) if (!status(anns[i])) return i;
  return 0;
}

/** Where to land when a video is opened: its first recorded pick, else frame 0. */
function startFrame(a) {
  for (var i = 0; i < a.frames.length; i++) if (a.frames[i] !== null) return a.frames[i];
  return 0;
}

/* ------------------------------------------------------------------- CSV */

function csvFields(num) {
  var f = ['filename', 'fps'];
  for (var i = 1; i <= num; i++) f.push('frame_' + i, 'sec_' + i);
  f.push('status');
  return f;
}

function fix6(v) { return v.toFixed(6); }

/** One CSV row as strings, in csvFields order (same formatting as Python: fps and
 *  sec with 6 decimals, frames as integers, missing values empty). */
function rowValues(a) {
  var fps = a.fps;
  var out = [a.filename, fps ? fix6(fps) : ''];
  for (var i = 0; i < a.num; i++) {
    var fr = a.frames[i];
    out.push(fr === null ? '' : String(fr));
    out.push(fr === null || !fps ? '' : fix6(fr / fps));
  }
  out.push(status(a));
  return out;
}

function csvCell(s) {
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** The whole CSV text. Lines end with CRLF, like Python's csv module. */
function buildCsv(anns, num) {
  var lines = [csvFields(num).join(',')];
  for (var i = 0; i < anns.length; i++) lines.push(rowValues(anns[i]).map(csvCell).join(','));
  return lines.join('\r\n') + '\r\n';
}

/** Minimal RFC 4180 parser: returns an array of rows (arrays of strings). */
function parseCsv(text) {
  var rows = [], row = [], cell = '', i = 0, q = false, c;
  if (text.charCodeAt(0) === 0xfeff) i = 1;   // BOM (e.g. after a round trip through Excel)
  for (; i < text.length; i++) {
    c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r') { /* handled with \n */ }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Parsed CSV -> { header, records: [{column: value}] }. */
function csvRecords(text) {
  var rows = parseCsv(text);
  var header = rows.length ? rows[0] : [];
  var records = [];
  for (var r = 1; r < rows.length; r++) {
    if (rows[r].length === 1 && rows[r][0] === '') continue;
    var rec = {};
    for (var c = 0; c < header.length; c++) rec[header[c]] = rows[r][c] !== undefined ? rows[r][c] : '';
    records.push(rec);
  }
  return { header: header, records: records };
}

/** How many frame_i columns a header has, i.e. the N it was written with (0 if none). */
function inferNumFromHeader(header) {
  var m = 0;
  for (var i = 0; i < header.length; i++) {
    var mt = /^frame_(\d+)$/.exec(header[i]);
    if (mt) m = Math.max(m, parseInt(mt[1], 10));
  }
  return m;
}

/** Load CSV records into anns (matched by filename). Only the overlapping slots
 *  are read, so a CSV with a different N is tolerated. Returns how many matched.
 *  The CSV's fps fills in where the video's own fps is still unknown. */
function applyRecords(anns, records, num) {
  var byName = {}, matched = 0;
  for (var i = 0; i < anns.length; i++) byName[anns[i].filename] = anns[i];
  for (var r = 0; r < records.length; r++) {
    var rec = records[r];
    var a = byName[rec.filename];
    if (!a) continue;
    matched++;
    a.excluded = rec.status === 'EXCLUDED' || rec.status === 'BUST';   // BUST: older CSVs / the Python version
    for (var k = 1; k <= num; k++) {
      var v = rec['frame_' + k];
      a.frames[k - 1] = (v === undefined || v === '') ? null : parseInt(v, 10);
      if (a.frames[k - 1] !== null && isNaN(a.frames[k - 1])) a.frames[k - 1] = null;
    }
    var fps = parseFloat(rec.fps);
    if (!a.fps && fps > 0) a.fps = fps;
  }
  return matched;
}

/* -------------------------------------------------------------- settings */

function defaultSettings() {
  return { step: DEFAULT_STEP, num: 1, fastMult: FAST_MULTIPLIER,
           exts: DEFAULT_EXTS.slice(), recursive: false, showHelp: true, showList: false, ghost: false, sound: false };
}

function isPosInt(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 1; }

/** Validate stored settings. Missing or bad entries fall back to the built-in
 *  defaults, so the app never fails to start. */
function sanitizeSettings(data) {
  var out = defaultSettings();
  if (!data || typeof data !== 'object') return out;
  if (isPosInt(data.step)) out.step = Math.min(data.step, MAX_STEP);
  if (isPosInt(data.num)) out.num = Math.min(data.num, MAX_N);
  if (isPosInt(data.fastMult)) out.fastMult = Math.min(data.fastMult, MAX_FAST);
  if (Array.isArray(data.exts)) {
    var e = parseExts(data.exts.join(' '));
    if (e.length) out.exts = e;
  }
  if (typeof data.recursive === 'boolean') out.recursive = data.recursive;
  if (typeof data.showHelp === 'boolean') out.showHelp = data.showHelp;
  if (typeof data.showList === 'boolean') out.showList = data.showList;
  if (typeof data.ghost === 'boolean') out.ghost = data.ghost;
  if (typeof data.sound === 'boolean') out.sound = data.sound;
  return out;
}

/** "mp4, .MOV webm" -> ['mp4', 'mov', 'webm'] (case-insensitive, no dots, no repeats). */
function parseExts(text) {
  var out = [];
  String(text).split(/[\s,;]+/).forEach(function (t) {
    t = t.toLowerCase().replace(/^\.+/, '');
    if (t && /^[a-z0-9]+$/.test(t) && out.indexOf(t) < 0) out.push(t);
  });
  return out;
}

function hasExt(name, exts) {
  var dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return exts.indexOf(name.slice(dot + 1).toLowerCase()) >= 0;
}

/** Sort key for the processing order: by path, like the Python version (which
 *  sorts full paths). Plain code-point order, as Python's sorted(). */
function comparePaths(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

function clampStep(v) { return Math.max(1, Math.min(MAX_STEP, v)); }

/* ------------------------------------------------------------------ time */

/** "mm:ss.sss" like the Python version, or '--'. */
function fmtTime(frame, fps) {
  if (frame === null || frame === undefined || !fps) return '--';
  var sec = frame / fps;
  var m = Math.floor(sec / 60);
  var s = sec - 60 * m;
  var ss = s.toFixed(3);
  if (s < 10) ss = '0' + ss;
  return (m < 10 ? '0' : '') + m + ':' + ss;
}

/** Media time to seek to so the browser shows `frame`: the middle of the frame,
 *  which keeps rounding from landing on the neighbour. */
function frameToTime(frame, fps, duration) {
  var t = (frame + 0.5) / fps;
  if (duration && t > duration) t = Math.max(0, duration - 0.5 / fps);
  return t;
}

/** Common frame rates; an estimate within 1% snaps to the nearest one. */
var STANDARD_FPS = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48000 / 1001, 48, 50,
                    60000 / 1001, 60, 90, 100, 120000 / 1001, 120, 240];

function snapFps(fps) {
  var best = fps, bestErr = 0.01;
  for (var i = 0; i < STANDARD_FPS.length; i++) {
    var err = Math.abs(fps - STANDARD_FPS[i]) / STANDARD_FPS[i];
    if (err < bestErr) { best = STANDARD_FPS[i]; bestErr = err; }
  }
  return best;
}

/** Judge a measurement: frame-to-frame media time gaps (seconds) while playing.
 *  Returns { fps, raw, reliable } or null. `reliable` only when there are enough
 *  gaps, most of them agree with the median (skipped frames show up as outliers),
 *  and the rate is a standard one. An unreliable result must not be used as is:
 *  the caller asks the user, offering `fps` as a suggestion. */
function analyzeGaps(gaps) {
  var g = gaps.filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; });
  if (!g.length) return null;
  var med = g[Math.floor(g.length / 2)];
  var agree = g.filter(function (x) { return Math.abs(x - med) / med < 0.02; }).length;
  var raw = 1 / med;
  var snapped = snapFps(raw);
  var standard = STANDARD_FPS.some(function (s) { return Math.abs(raw - s) / s < 0.01; });
  var reliable = g.length >= 8 && agree / g.length >= 0.7 && standard;
  return { fps: snapped, raw: raw, reliable: reliable };
}

/** A typed fps: a positive number below 10000, else null. */
function parseFps(text) {
  var f = parseFloat(String(text).replace(',', '.'));
  return f > 0 && f < 10000 ? f : null;
}

/** fps from a known span: frames `a` and `b` are `sec` seconds apart (e.g. a stopwatch
 *  in the picture, or the first and last frame of a clip of known length).
 *  Frame numbers are whole and >= 0, a != b, sec > 0; anything else gives null. */
function fpsFromSpan(a, b, sec) {
  var fa = Number(String(a).trim()), fb = Number(String(b).trim());
  var s = parseFloat(String(sec).replace(',', '.'));
  if (String(a).trim() === '' || String(b).trim() === '') return null;
  if (!Number.isInteger(fa) || !Number.isInteger(fb) || fa < 0 || fb < 0 || fa === fb) return null;
  if (!(s > 0)) return null;
  var f = Math.abs(fb - fa) / s;
  return f < 10000 ? f : null;
}

/* -------------------------------------------------------- MP4 / MOV header */

/** Read a box header at `pos` in a DataView. Returns {type, size, header} or null. */
function boxAt(dv, pos, end) {
  if (pos + 8 > end) return null;
  var size = dv.getUint32(pos);
  var type = String.fromCharCode(dv.getUint8(pos + 4), dv.getUint8(pos + 5),
                                 dv.getUint8(pos + 6), dv.getUint8(pos + 7));
  var header = 8;
  if (size === 1) {
    if (pos + 16 > end) return null;
    size = dv.getUint32(pos + 8) * 4294967296 + dv.getUint32(pos + 12);
    header = 16;
  } else if (size === 0) {
    size = end - pos;
  }
  if (size < header) return null;
  return { type: type, size: size, header: header };
}

function findChild(dv, start, end, type) {
  var pos = start;
  while (pos < end) {
    var b = boxAt(dv, pos, end);
    if (!b) return null;
    if (b.type === type) return { start: pos + b.header, end: Math.min(end, pos + b.size) };
    pos += b.size;
  }
  return null;
}

function childrenOf(dv, start, end, type) {
  var out = [], pos = start;
  while (pos < end) {
    var b = boxAt(dv, pos, end);
    if (!b) break;
    if (b.type === type) out.push({ start: pos + b.header, end: Math.min(end, pos + b.size) });
    pos += b.size;
  }
  return out;
}

/** Given the bytes of a `moov` box's payload, find the video track and return
 *  { fps, frames } from its sample table (fps = samples / media duration, the
 *  same number OpenCV reports for constant-rate video). null if not found. */
function parseMoov(buffer) {
  var dv = new DataView(buffer);
  var traks = childrenOf(dv, 0, dv.byteLength, 'trak');
  for (var i = 0; i < traks.length; i++) {
    var mdia = findChild(dv, traks[i].start, traks[i].end, 'mdia');
    if (!mdia) continue;
    var hdlr = findChild(dv, mdia.start, mdia.end, 'hdlr');
    if (!hdlr || hdlr.start + 12 > hdlr.end) continue;
    var handler = String.fromCharCode(dv.getUint8(hdlr.start + 8), dv.getUint8(hdlr.start + 9),
                                      dv.getUint8(hdlr.start + 10), dv.getUint8(hdlr.start + 11));
    if (handler !== 'vide') continue;
    var mdhd = findChild(dv, mdia.start, mdia.end, 'mdhd');
    if (!mdhd) continue;
    var version = dv.getUint8(mdhd.start);
    var timescale = version === 1 ? dv.getUint32(mdhd.start + 20) : dv.getUint32(mdhd.start + 12);
    var minf = findChild(dv, mdia.start, mdia.end, 'minf');
    var stbl = minf && findChild(dv, minf.start, minf.end, 'stbl');
    var stts = stbl && findChild(dv, stbl.start, stbl.end, 'stts');
    if (!stts || !timescale) continue;
    var n = dv.getUint32(stts.start + 4);
    var samples = 0, ticks = 0, p = stts.start + 8;
    for (var k = 0; k < n && p + 8 <= stts.end; k++, p += 8) {
      var count = dv.getUint32(p), delta = dv.getUint32(p + 4);
      samples += count;
      ticks += count * delta;
    }
    if (!samples || !ticks) continue;
    return { fps: samples * timescale / ticks, frames: samples,
             slowmoHint: appleMetaInt(dv, 'com.apple.quicktime.full-frame-rate-playback-intent') === 0 };
  }
  return null;
}

/** An integer value from QuickTime metadata (moov/meta/keys + ilst), or null.
 *  iPhone slow-motion exports carry full-frame-rate-playback-intent = 0: their
 *  stored frame rate (e.g. 30) is the playback rate, not the capture rate. */
function appleMetaInt(dv, wanted) {
  var meta = findChild(dv, 0, dv.byteLength, 'meta');
  if (!meta) return null;
  // QuickTime 'meta' has no version/flags; ISO 'meta' has 4 bytes of them.
  var keys = findChild(dv, meta.start, meta.end, 'keys') || findChild(dv, meta.start + 4, meta.end, 'keys');
  var base = keys && findChild(dv, meta.start, meta.end, 'keys') ? meta.start : meta.start + 4;
  var ilst = keys && findChild(dv, base, meta.end, 'ilst');
  if (!keys || !ilst) return null;
  var n = dv.getUint32(keys.start + 4), p = keys.start + 8, index = 0;
  for (var k = 1; k <= n && p + 8 <= keys.end; k++) {
    var size = dv.getUint32(p);
    if (size < 8) return null;
    var name = '';
    for (var c = p + 8; c < p + size; c++) name += String.fromCharCode(dv.getUint8(c));
    if (name === wanted) { index = k; break; }
    p += size;
  }
  if (!index) return null;
  var pos = ilst.start;
  while (pos + 8 <= ilst.end) {
    var item = boxAt(dv, pos, ilst.end);
    if (!item) return null;
    if (dv.getUint32(pos + 4) === index) {
      var data = findChild(dv, pos + item.header, pos + item.size, 'data');
      if (!data) return null;
      var len = data.end - (data.start + 8), v = 0;
      if (len < 1 || len > 8) return null;   // iPhone writes an 8-byte integer
      for (var b = 0; b < len; b++) v = v * 256 + dv.getUint8(data.start + 8 + b);
      return v;
    }
    pos += item.size;
  }
  return null;
}

/** For the fps check on opening: are all known fps equal (within 1e-6)?
 *  Returns the common fps, or null if any is unknown or they differ. */
function commonFps(list) {
  if (!list.length) return null;
  for (var i = 0; i < list.length; i++) if (!list[i]) return null;
  for (i = 1; i < list.length; i++) if (Math.abs(list[i] - list[0]) > 1e-6) return null;
  return list[0];
}

/* ----------------------------------------------------- Matroska / WebM header */

function readVint(u8, pos, keepMarker) {
  var first = u8[pos];
  if (first === undefined || first === 0) return null;
  var len = 1, mask = 0x80;
  while (!(first & mask)) { len++; mask >>= 1; }
  var value = keepMarker ? first : (first & (mask - 1));
  for (var i = 1; i < len; i++) {
    if (pos + i >= u8.length) return null;
    value = value * 256 + u8[pos + i];
  }
  return { value: value, length: len };
}

/** Best effort: the video track's DefaultDuration (ns per frame) from the first
 *  bytes of a Matroska / WebM file. Many browser-recorded WebM files lack it;
 *  then this returns null and the caller measures the rate instead. */
function parseMkvFps(buffer) {
  var u8 = new Uint8Array(buffer);
  for (var i = 0; i + 4 < u8.length; i++) {
    if (u8[i] === 0x23 && u8[i + 1] === 0xe3 && u8[i + 2] === 0x83) {
      var size = readVint(u8, i + 3, false);
      if (!size || size.value < 1 || size.value > 8) continue;
      var v = 0, p = i + 3 + size.length;
      for (var k = 0; k < size.value; k++) v = v * 256 + u8[p + k];
      if (v > 0) return snapFps(1e9 / v);
    }
  }
  return null;
}

/* ------------------------------------------------------------------ keys */

/** Map a keydown (key, code, shiftKey) to an action. Digits use the physical key
 *  (`code`), so shift+digit clears a slot on any keyboard layout — the Python
 *  version needed a JIS/US switch because OpenCV only sees the typed symbol. */
function keyAction(ev) {
  var key = ev.key, code = ev.code || '';
  var dm = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  if (dm) return { type: ev.shiftKey ? 'clear' : 'record', slot: parseInt(dm[1], 10) };
  if ((code === 'Digit0' || code === 'Numpad0') && !ev.shiftKey) return { type: 'zoomReset' };
  if (!code && /^[1-9]$/.test(key)) return { type: 'record', slot: parseInt(key, 10) };
  switch (key) {
    case 'ArrowRight': return { type: ev.shiftKey ? 'fastFwd' : 'fwd' };
    case 'ArrowLeft': return { type: ev.shiftKey ? 'fastBack' : 'back' };
    case 'l': case '.': return { type: 'fwd' };
    case 'j': case ',': return { type: 'back' };
    case 'L': case '>': return { type: 'fastFwd' };
    case 'J': case '<': return { type: 'fastBack' };
    case 'g': return { type: 'head' };
    case ']': case '+': case '=': return { type: 'stepUp' };
    case '[': case '-': case '_': return { type: 'stepDown' };
    case 'f': return { type: 'typeStep' };
    case 's': return { type: 'settings' };
    case 'x': case 'b': return { type: 'excluded' };   // x = exclude (b kept from the Python version)
    case 'n': return { type: 'nextVideo' };
    case 'p': return { type: 'prevVideo' };
    case 'w': return { type: 'save' };
    case 'h': return { type: 'toggleHelp' };
    // additions over the Python version
    case ' ': case 'Spacebar': return { type: 'play' };
    case 'ArrowUp': return { type: 'speedUp' };
    case 'ArrowDown': return { type: 'speedDown' };
    case 'N': return { type: 'nextPending' };
    case 'P': return { type: 'prevPending' };
    case 'v': return { type: 'toggleList' };
    case 'o': return { type: 'toggleGhost' };
    case 'm': return { type: 'toggleSound' };
  }
  return null;
}

/** Next (dir 1) / previous (dir -1) video that is not done (status empty), after
 *  `from`, wrapping around. -1 if every other video is done. */
function nextPendingIndex(anns, from, dir) {
  var n = anns.length;
  for (var k = 1; k < n; k++) {
    var i = ((from + dir * k) % n + n) % n;
    if (!status(anns[i])) return i;
  }
  return -1;
}

/** Time between consecutive recorded picks, in slot order:
 *  [{ from, to, frames, sec }] (sec null when fps is unknown). */
function intervals(frames, fps) {
  var out = [], prev = null;
  for (var i = 0; i < frames.length; i++) {
    if (frames[i] === null) continue;
    if (prev !== null) {
      var d = frames[i] - frames[prev];
      out.push({ from: prev + 1, to: i + 1, frames: d, sec: fps ? d / fps : null });
    }
    prev = i;
  }
  return out;
}

/** Undo: a deep copy of one video's record, and putting it back. */
function snapshot(a) {
  var stash = {};
  for (var k in a.stash) if (Object.prototype.hasOwnProperty.call(a.stash, k)) stash[k] = a.stash[k];
  return { frames: a.frames.slice(), excluded: a.excluded, stash: stash, num: a.num };
}

function restore(a, snap) {
  a.frames = snap.frames.slice();
  a.excluded = snap.excluded;
  a.stash = {};
  for (var k in snap.stash) if (Object.prototype.hasOwnProperty.call(snap.stash, k)) a.stash[k] = snap.stash[k];
  a.num = snap.num;
}

/** Playback speed range (same as video-loop-player) and the presets the
 *  up / down keys step through. Any value in the range can also be typed. */
var MIN_SPEED = 0.1, MAX_SPEED = 5;
var SPEEDS = [0.1, 0.2, 0.25, 0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 5];

function clampSpeed(v) { return Math.round(Math.max(MIN_SPEED, Math.min(MAX_SPEED, v)) * 1000) / 1000; }

/** A typed speed ("0.3", "1,5", "2x") -> number in range, or null. */
function parseSpeed(text) {
  var v = parseFloat(String(text).replace(',', '.').replace(/[x×]/gi, ''));
  return v > 0 && isFinite(v) ? clampSpeed(v) : null;
}

/** The next preset above (dir 1) or below (dir -1) `cur`, also from a typed value. */
function nextSpeed(cur, dir) {
  var i;
  if (dir > 0) {
    for (i = 0; i < SPEEDS.length; i++) if (SPEEDS[i] > cur + 1e-9) return SPEEDS[i];
    return SPEEDS[SPEEDS.length - 1];
  }
  for (i = SPEEDS.length - 1; i >= 0; i--) if (SPEEDS[i] < cur - 1e-9) return SPEEDS[i];
  return SPEEDS[0];
}

/** Frame shown at a media time while playing (frames start at k / fps). */
function frameAtTime(t, fps) { return Math.max(0, Math.floor(t * fps + 1e-6)); }

/** Zoom view: scale >= 1 and a pan that keeps the picture covering the box. */
function clampView(v, w, h) {
  var s = Math.max(1, Math.min(16, v.scale));
  var mx = (s - 1) * w / 2, my = (s - 1) * h / 2;
  return { scale: s, x: Math.max(-mx, Math.min(mx, v.x)), y: Math.max(-my, Math.min(my, v.y)) };
}

/** Zoom by `factor` keeping the point (px, py) — measured from the box centre — still. */
function zoomAt(v, factor, px, py, w, h) {
  var s = Math.max(1, Math.min(16, v.scale * factor));
  var k = s / v.scale;
  return clampView({ scale: s, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, w, h);
}

/** New frame index after a move, clamped to [0, total-1]. */
function moveFrame(cur, delta, total) {
  var last = Math.max(0, (total || 1) - 1);
  return Math.max(0, Math.min(last, cur + delta));
}

var api = {
  DEFAULT_STEP: DEFAULT_STEP, FAST_MULTIPLIER: FAST_MULTIPLIER, MAX_STEP: MAX_STEP,
  MIN_N: MIN_N, MAX_N: MAX_N, MIN_FAST: MIN_FAST, MAX_FAST: MAX_FAST,
  DEFAULT_EXTS: DEFAULT_EXTS, CSV_NAME: CSV_NAME, SLOT_COLORS: SLOT_COLORS,
  slotColor: slotColor,
  makeAnnotation: makeAnnotation, status: status, pending: pending,
  setSlot: setSlot, clearSlot: clearSlot, toggleExclude: toggleExclude,
  resize: resize, resizeAll: resizeAll, maxRecordedSlot: maxRecordedSlot,
  doneCount: doneCount, firstPendingIndex: firstPendingIndex, startFrame: startFrame,
  csvFields: csvFields, rowValues: rowValues, buildCsv: buildCsv, parseCsv: parseCsv,
  csvRecords: csvRecords, inferNumFromHeader: inferNumFromHeader, applyRecords: applyRecords,
  defaultSettings: defaultSettings, sanitizeSettings: sanitizeSettings,
  parseExts: parseExts, hasExt: hasExt, comparePaths: comparePaths, clampStep: clampStep,
  fmtTime: fmtTime, frameToTime: frameToTime, snapFps: snapFps, analyzeGaps: analyzeGaps, parseFps: parseFps, fpsFromSpan: fpsFromSpan,
  boxAt: boxAt, parseMoov: parseMoov, appleMetaInt: appleMetaInt, commonFps: commonFps, parseMkvFps: parseMkvFps,
  keyAction: keyAction, moveFrame: moveFrame, nextPendingIndex: nextPendingIndex, intervals: intervals,
  snapshot: snapshot, restore: restore, SPEEDS: SPEEDS, MIN_SPEED: MIN_SPEED, MAX_SPEED: MAX_SPEED, clampSpeed: clampSpeed,
  parseSpeed: parseSpeed, nextSpeed: nextSpeed, frameAtTime: frameAtTime,
  clampView: clampView, zoomAt: zoomAt
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
else global.VFP = api;
})(this);
