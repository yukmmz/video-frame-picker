/* Unit tests for core.js and strings.js (no DOM).   node --test
 * fixture_python.csv was written by the Python version's save_csv(), so the
 * CSV tests pin the two tools to the same format. */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../core.js');
const S = require('../strings.js');

const FIXTURE = fs.readFileSync(path.join(__dirname, 'fixture_python.csv'), 'utf8');

function fixtureAnns() {
  const anns = [C.makeAnnotation('clip_a.mp4', 30000 / 1001, 3),
                C.makeAnnotation('b,quoted.mov', 60, 3),
                C.makeAnnotation('clip_c.webm', 25, 3)];
  C.setSlot(anns[0], 1, 42); C.setSlot(anns[0], 2, 158); C.setSlot(anns[0], 3, 0);
  C.setSlot(anns[1], 2, 7);
  anns[2].excluded = true;
  return anns;
}

// Same format as the Python version, except the status of an excluded video: EXCLUDED (the Python version wrote BUST).
const FIXTURE_WEB = FIXTURE.replace(',BUST\r\n', ',EXCLUDED\r\n');

test('buildCsv matches the Python version byte for byte (status EXCLUDED instead of BUST)', () => {
  assert.notEqual(FIXTURE_WEB, FIXTURE);
  assert.equal(C.buildCsv(fixtureAnns(), 3), FIXTURE_WEB);
});

test('CSV round trip: parse the Python CSV (BUST = excluded) and resume', () => {
  const csv = C.csvRecords(FIXTURE);
  assert.equal(C.inferNumFromHeader(csv.header), 3);
  const anns = [C.makeAnnotation('clip_a.mp4', 30000 / 1001, 3),
                C.makeAnnotation('b,quoted.mov', 60, 3),
                C.makeAnnotation('clip_c.webm', 25, 3),
                C.makeAnnotation('new.mp4', 30, 3)];
  assert.equal(C.applyRecords(anns, csv.records, 3), 3);
  assert.deepEqual(anns[0].frames, [42, 158, 0]);
  assert.deepEqual(anns[1].frames, [null, 7, null]);
  assert.equal(C.status(anns[2]), 'EXCLUDED');
  assert.equal(C.doneCount(anns), 2);
  assert.equal(C.firstPendingIndex(anns), 1);
  assert.equal(C.buildCsv(anns.slice(0, 3), 3), FIXTURE_WEB);
});

test('applyRecords tolerates a different N and fills a missing fps', () => {
  const csv = C.csvRecords(FIXTURE);
  const anns = [C.makeAnnotation('clip_a.mp4', null, 2)];
  C.applyRecords(anns, csv.records, 2);
  assert.deepEqual(anns[0].frames, [42, 158]);
  assert.ok(Math.abs(anns[0].fps - 29.97003) < 1e-5);
});

test('parseCsv handles BOM, quotes and a missing final newline', () => {
  assert.deepEqual(C.parseCsv('﻿a,b\r\n"x,""y""",2'), [['a', 'b'], ['x,"y"', '2']]);
});

test('status, pending, exclude', () => {
  const a = C.makeAnnotation('v', 30, 2);
  assert.equal(C.status(a), '');
  assert.deepEqual(C.pending(a), [1, 2]);
  C.setSlot(a, 1, 10); C.setSlot(a, 2, 20);
  assert.equal(C.status(a), 'OK');
  assert.equal(C.toggleExclude(a), true);
  assert.deepEqual(a.frames, [null, null]);
  assert.equal(C.status(a), 'EXCLUDED');
  C.setSlot(a, 1, 5);          // recording brings an excluded video back
  assert.equal(a.excluded, false);
});

test('lowering N stashes picks, raising N restores them; explicit clear is final', () => {
  const a = C.makeAnnotation('v', 30, 3);
  C.setSlot(a, 1, 1); C.setSlot(a, 2, 2); C.setSlot(a, 3, 3);
  C.resize(a, 1);
  assert.deepEqual(a.frames, [1]);
  assert.equal(C.maxRecordedSlot([a]), 3);
  C.resize(a, 3);
  assert.deepEqual(a.frames, [1, 2, 3]);
  C.resize(a, 2);
  C.resize(a, 3);
  assert.deepEqual(a.frames, [1, 2, 3]);
  C.clearSlot(a, 3);
  C.resize(a, 2); C.resize(a, 3);
  assert.deepEqual(a.frames, [1, 2, null]);
  C.resize(a, 1);
  C.toggleExclude(a);               // excluding also drops hidden picks
  C.toggleExclude(a);
  C.resize(a, 3);
  assert.deepEqual(a.frames, [null, null, null]);
});

test('startFrame and moveFrame', () => {
  const a = C.makeAnnotation('v', 30, 3);
  assert.equal(C.startFrame(a), 0);
  C.setSlot(a, 2, 77);
  assert.equal(C.startFrame(a), 77);
  assert.equal(C.moveFrame(5, -10, 100), 0);
  assert.equal(C.moveFrame(95, 10, 100), 99);
});

test('fmtTime matches the Python format', () => {
  assert.equal(C.fmtTime(158, 30000 / 1001), '00:05.272');
  assert.equal(C.fmtTime(3600, 30), '02:00.000');
  assert.equal(C.fmtTime(null, 30), '--');
});

test('frameToTime aims at the middle of the frame and stays inside the video', () => {
  assert.equal(C.frameToTime(0, 25), 0.02);
  assert.ok(C.frameToTime(99, 25, 4) < 4);
});

test('settings are sanitised', () => {
  assert.deepEqual(C.sanitizeSettings(null), C.defaultSettings());
  const s = C.sanitizeSettings({ step: 5, num: 20, fastMult: 0, exts: ['.MP4', 'mov', 'bad ext!'], recursive: true });
  assert.equal(s.step, 5);
  assert.equal(s.num, 9);
  assert.equal(s.fastMult, C.FAST_MULTIPLIER);
  assert.deepEqual(s.exts, ['mp4', 'mov', 'bad']);
  assert.equal(s.recursive, true);
  assert.deepEqual(C.parseExts('mp4, .MOV;webm webm'), ['mp4', 'mov', 'webm']);
  assert.equal(C.hasExt('a/B.MOV', ['mov']), true);
  assert.equal(C.hasExt('frame_timing.csv', C.DEFAULT_EXTS), false);
});

test('sound: muted by default, the stored choice is kept, m toggles it', () => {
  assert.equal(C.defaultSettings().sound, false);
  assert.equal(C.sanitizeSettings({ sound: true }).sound, true);
  assert.equal(C.sanitizeSettings({ sound: 'yes' }).sound, false);
  assert.deepEqual(C.keyAction({ key: 'm', code: 'KeyM' }), { type: 'toggleSound' });
});

test('keyAction: digits by physical key, so shift+digit works on JIS and US', () => {
  assert.deepEqual(C.keyAction({ key: '3', code: 'Digit3', shiftKey: false }), { type: 'record', slot: 3 });
  assert.deepEqual(C.keyAction({ key: '"', code: 'Digit2', shiftKey: true }), { type: 'clear', slot: 2 });   // JIS
  assert.deepEqual(C.keyAction({ key: '@', code: 'Digit2', shiftKey: true }), { type: 'clear', slot: 2 });   // US
  assert.deepEqual(C.keyAction({ key: 'ArrowRight', code: 'ArrowRight', shiftKey: true }), { type: 'fastFwd' });
  assert.deepEqual(C.keyAction({ key: 'L', code: 'KeyL', shiftKey: true }), { type: 'fastFwd' });
  assert.deepEqual(C.keyAction({ key: '<', code: 'Comma', shiftKey: true }), { type: 'fastBack' });
  assert.deepEqual(C.keyAction({ key: ',', code: 'Comma' }), { type: 'back' });
  assert.deepEqual(C.keyAction({ key: '+', code: 'Semicolon', shiftKey: true }), { type: 'stepUp' });
  assert.deepEqual(C.keyAction({ key: 'x', code: 'KeyX' }), { type: 'excluded' });
  assert.equal(C.keyAction({ key: 'q', code: 'KeyQ' }), null);
  assert.deepEqual(C.keyAction({ key: '0', code: 'Digit0' }), { type: 'zoomReset' });   // added: 0 resets the zoom
});

test('fps helpers', () => {
  assert.ok(Math.abs(C.snapFps(29.95) - 30000 / 1001) < 1e-6);
  assert.equal(C.snapFps(33.3), 33.3);
  const steady = Array(20).fill(1 / 25).concat([2 / 25]);          // one skipped frame
  assert.deepEqual(C.analyzeGaps(steady), { fps: 25, raw: 25, reliable: true });
  const ntsc = Array(20).fill(1001 / 60000);
  assert.ok(C.analyzeGaps(ntsc).reliable && Math.abs(C.analyzeGaps(ntsc).fps - 60000 / 1001) < 1e-9);
  assert.equal(C.analyzeGaps(Array(4).fill(1 / 30)).reliable, false);          // too few frames
  assert.equal(C.analyzeGaps([0.03, 0.05, 0.02, 0.07, 0.04, 0.06, 0.03, 0.05, 0.08]).reliable, false);  // unstable
  assert.equal(C.analyzeGaps(Array(20).fill(1 / 37)).reliable, false);         // not a standard rate
  assert.equal(C.analyzeGaps(Array(20).fill(1 / 37)).fps, 37);
  assert.equal(C.analyzeGaps([]), null);
  assert.equal(C.parseFps('59,94'), 59.94);
  assert.equal(C.parseFps('0'), null);
  assert.equal(C.parseFps('abc'), null);
  assert.equal(C.fpsFromSpan(0, 1199, 5), 239.8);              // first to last frame of a 5 s clip
  assert.equal(C.fpsFromSpan('300', '60', '1'), 240);          // order does not matter; text is fine
  assert.equal(C.fpsFromSpan(10, 10, 1), null);
  assert.equal(C.fpsFromSpan(0, 1.5, 1), null);
  assert.equal(C.fpsFromSpan('', 10, 1), null);
  assert.equal(C.fpsFromSpan(0, 10, 0), null);
  assert.equal(C.fpsFromSpan(-1, 10, 1), null);
});

test('keys added over the Python version', () => {
  assert.deepEqual(C.keyAction({ key: ' ', code: 'Space' }), { type: 'play' });
  assert.deepEqual(C.keyAction({ key: 'ArrowUp', code: 'ArrowUp' }), { type: 'speedUp' });
  assert.deepEqual(C.keyAction({ key: 'N', code: 'KeyN', shiftKey: true }), { type: 'nextPending' });
  assert.deepEqual(C.keyAction({ key: 'n', code: 'KeyN' }), { type: 'nextVideo' });
  assert.deepEqual(C.keyAction({ key: '0', code: 'Digit0' }), { type: 'zoomReset' });
  assert.deepEqual(C.keyAction({ key: 'o', code: 'KeyO' }), { type: 'toggleGhost' });
  assert.deepEqual(C.keyAction({ key: 'v', code: 'KeyV' }), { type: 'toggleList' });
});

test('nextPendingIndex skips done videos and wraps', () => {
  const anns = ['a', 'b', 'c', 'd'].map(n => C.makeAnnotation(n, 30, 1));
  C.setSlot(anns[1], 1, 5); anns[2].excluded = true;
  assert.equal(C.nextPendingIndex(anns, 0, 1), 3);
  assert.equal(C.nextPendingIndex(anns, 3, 1), 0);
  assert.equal(C.nextPendingIndex(anns, 0, -1), 3);
  assert.equal(C.nextPendingIndex([anns[1], anns[2]], 0, 1), -1);
});

test('intervals between consecutive recorded picks', () => {
  assert.deepEqual(C.intervals([10, null, 40, 70], 30), [
    { from: 1, to: 3, frames: 30, sec: 1 }, { from: 3, to: 4, frames: 30, sec: 1 }]);
  assert.deepEqual(C.intervals([null, 5], 30), []);
  assert.equal(C.intervals([0, 3], null)[0].sec, null);
});

test('snapshot / restore is a deep copy', () => {
  const a = C.makeAnnotation('v', 30, 2);
  C.setSlot(a, 1, 4);
  const snap = C.snapshot(a);
  C.setSlot(a, 2, 9); C.resize(a, 1);
  C.restore(a, snap);
  assert.deepEqual([a.frames, a.num, a.stash], [[4, null], 2, {}]);
  a.frames[0] = 99;
  assert.equal(snap.frames[0], 4);
});

test('speeds, frameAtTime, zoom', () => {
  assert.equal(C.nextSpeed(1, 1), 1.25);
  assert.equal(C.nextSpeed(5, 1), 5);
  assert.equal(C.nextSpeed(1, -1), 0.75);
  assert.equal(C.nextSpeed(0.1, -1), 0.1);
  assert.equal(C.nextSpeed(0.6, 1), 0.75);     // from a typed value to the next preset
  assert.equal(C.nextSpeed(0.6, -1), 0.5);
  assert.equal(C.parseSpeed('1,5x'), 1.5);
  assert.equal(C.parseSpeed('0.05'), 0.1);       // clamped to the range
  assert.equal(C.parseSpeed('9'), 5);
  assert.equal(C.parseSpeed('abc'), null);
  assert.equal(C.frameAtTime(1001 / 30000 * 7, 30000 / 1001), 7);
  assert.deepEqual(C.clampView({ scale: 0.5, x: 10, y: 10 }, 100, 100), { scale: 1, x: 0, y: 0 });
  const v = C.zoomAt({ scale: 1, x: 0, y: 0 }, 2, 20, 0, 100, 100);
  assert.deepEqual(v, { scale: 2, x: -20, y: 0 });     // the point 20px right of centre stays put
  assert.deepEqual(C.clampView({ scale: 2, x: 999, y: -999 }, 100, 100), { scale: 2, x: 50, y: -50 });
});

/* ---- MP4: a synthetic moov (one video track, 59.94 fps, 200 frames) ---- */

function box(type, ...payloads) {
  const body = Buffer.concat(payloads);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, 'ascii');
  return Buffer.concat([head, body]);
}
function u32(...vals) { const b = Buffer.alloc(4 * vals.length); vals.forEach((v, i) => b.writeUInt32BE(v, 4 * i)); return b; }

function videoTrak(handler, timescale, entries) {
  const mdhd = box('mdhd', u32(0, 0, 0, timescale, 0, 0));
  const hdlr = box('hdlr', u32(0, 0), Buffer.from(handler, 'ascii'), u32(0, 0, 0));
  const stts = box('stts', u32(0, entries.length), ...entries.map(([c, d]) => u32(c, d)));
  return box('trak', box('mdia', mdhd, hdlr, box('minf', box('stbl', stts))));
}

test('parseMoov reads the video track (audio track first is skipped)', () => {
  const moov = Buffer.concat([videoTrak('soun', 48000, [[100, 1024]]),
                              videoTrak('vide', 60000, [[199, 1001], [1, 1001]])]);
  const buf = moov.buffer.slice(moov.byteOffset, moov.byteOffset + moov.byteLength);
  const r = C.parseMoov(buf);
  assert.equal(r.frames, 200);
  assert.ok(Math.abs(r.fps - 59.94005994) < 1e-6);
  assert.equal(r.slowmoHint, false);
  assert.equal(C.parseMoov(new ArrayBuffer(0)), null);
});

test('appleMetaInt finds the slow-motion hint (QuickTime meta: keys + ilst)', () => {
  const key = (name) => Buffer.concat([u32(8 + name.length), Buffer.from('mdta' + name, 'ascii')]);
  const keys = box('keys', u32(0, 2), key('com.apple.quicktime.make'),
                   key('com.apple.quicktime.full-frame-rate-playback-intent'));
  const data = (bytes) => box('data', u32(0x15, 0), Buffer.from(bytes));
  const item = (i, d) => { const b = box('xxxx', d); b.writeUInt32BE(i, 4); return b; };
  const ilst = box('ilst', item(1, box('data', u32(1, 0), Buffer.from('Apple'))), item(2, data([0])));
  const moov = Buffer.concat([videoTrak('vide', 2400, [[819, 80]]), box('meta', box('hdlr', u32(0, 0, 0, 0, 0, 0)), keys, ilst)]);
  const r = C.parseMoov(moov.buffer.slice(moov.byteOffset, moov.byteOffset + moov.byteLength));
  assert.deepEqual(r, { fps: 30, frames: 819, slowmoHint: true });
  const plain = videoTrak('vide', 2400, [[819, 80]]);
  assert.equal(C.parseMoov(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength)).slowmoHint, false);
});

test('commonFps', () => {
  assert.equal(C.commonFps([30, 30, 30]), 30);
  assert.equal(C.commonFps([30, 60]), null);
  assert.equal(C.commonFps([30, null]), null);
  assert.equal(C.commonFps([]), null);
});

test('parseMkvFps reads DefaultDuration', () => {
  // DefaultDuration (0x23E383), size 4, 40,000,000 ns -> 25 fps
  const b = Buffer.from([0x1a, 0x45, 0x23, 0xe3, 0x83, 0x84, 0x02, 0x62, 0x5a, 0x00, 0x00]);
  assert.equal(C.parseMkvFps(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), 25);
});

/* ---- real files (optional): scratch/videos made with ffmpeg, compared with OpenCV ---- */

const VIDS = path.join(__dirname, '..', 'scratch', 'videos');
const OPENCV = {   // cv2.CAP_PROP_FPS / CAP_PROP_FRAME_COUNT from the Python version
  'clip_a.mp4': [29.97002997002997, 150], 'clip_b.mov': [60, 120], 'clip_d.m4v': [59.94005994005994, 200]
};
test('real MP4/MOV/M4V headers agree with OpenCV', { skip: !fs.existsSync(VIDS) }, () => {
  for (const [name, [fps, frames]] of Object.entries(OPENCV)) {
    const data = fs.readFileSync(path.join(VIDS, name));
    let pos = 0, found = null;
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    while (pos < data.length) {
      const b = C.boxAt(dv, pos, data.length);
      if (b.type === 'moov') {
        const s = data.subarray(pos + b.header, pos + b.size);
        found = C.parseMoov(s.buffer.slice(s.byteOffset, s.byteOffset + s.length));
        break;
      }
      pos += b.size;
    }
    assert.ok(found, name);
    assert.ok(Math.abs(found.fps - fps) < 1e-9, name + ' fps ' + found.fps);
    assert.equal(found.frames, frames, name);
  }
});

/* ---- strings / changelog ---- */

test('CHANGELOG starts with APP_VERSION and has ja/en', () => {
  assert.equal(S.CHANGELOG[0].version, S.APP_VERSION);
  for (const e of S.CHANGELOG) for (const it of e.items) assert.ok(it.ja && it.en);
});

test('ja and en have the same keys', () => {
  const ja = Object.keys(S.STRINGS.ja).sort(), en = Object.keys(S.STRINGS.en).sort();
  assert.deepEqual(ja, en);
});

test('every data-i18n key in index.html exists', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const re = /data-i18n(?:-html|-title|-aria-label|-placeholder)?="([^"]+)"/g;
  let m;
  while ((m = re.exec(html))) assert.ok(m[1] in S.STRINGS.ja, 'missing key ' + m[1]);
});

test('every t() key in main.js exists', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const re = /\bt\('([^']+)'/g;
  let m;
  while ((m = re.exec(js))) {
    if (m[1].endsWith('_')) continue;   // a prefix completed at run time (fpsSrc_*)
    assert.ok(m[1] in S.STRINGS.ja, 'missing key ' + m[1]);
  }
  for (const src of ['header', 'csv', 'measured', 'user', 'span']) assert.ok('fpsSrc_' + src in S.STRINGS.ja);
});

test('feedback goes to the shared endpoint as this app', () => {
  assert.equal(S.APP_ID, 'video-frame-picker');
  assert.match(S.FEEDBACK_URL, /^https:\/\/script\.google\.com\/macros\/s\/AKfycbxFJ/);
});
