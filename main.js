/* Video Frame Picker — browser version of video-frame-picker-gui (Python / OpenCV).
 *
 * For each video, the user steps frame by frame and records up to N numbered
 * picks (keys 1..N), each stored as a frame index and a time in seconds.
 *
 * Two ways to keep the work:
 *   - folder mode (Chrome / Edge, File System Access API): the chosen folder's
 *     frame_timing.csv is read to resume and rewritten after every edit, exactly
 *     like the Python version.
 *   - browser mode (everything else, incl. iPad): the work is auto-saved in
 *     localStorage and exported with "Save CSV" (download).
 *
 * Frame model: the browser has no frame API, so a frame index f is shown by
 * seeking to the middle of the frame, (f + 0.5) / fps. fps and the frame count
 * come from the file itself (MP4/MOV sample table, Matroska DefaultDuration);
 * when the file does not say, fps is measured with requestVideoFrameCallback.
 * Pure logic lives in core.js (tested); this file is the DOM side.
 */

'use strict';

var C = VFP;   // core.js
var SETTINGS_KEY = 'video-frame-picker/settings';
var WORK_KEY = 'video-frame-picker/work';
var LANG_KEY = 'video-frame-picker/lang';
var SEEN_VERSION_KEY = 'video-frame-picker/seen-version';
var KEY_PREFIX = 'video-frame-picker/';

var els = {};
var t = function (key, params) { return I18N.t(key, params); };

var settings = C.defaultSettings();
var S = {
  mode: null,          // 'folder' | 'browser' | null (nothing loaded)
  dirHandle: null,     // folder mode: FileSystemDirectoryHandle
  folderName: '',
  items: [],           // [{ path, name, ext, file, frames }] in processing order
  anns: [],            // annotations, same order as items
  num: 1,
  idx: 0,
  cur: 0,              // current frame (the target; the video catches up)
  total: 0,            // frame count of the current video
  step: 1,
  inputBuf: null,      // null = normal / string = typing a step value
  flash: null,         // { text, err } save badge, kept until the next key press
  videoOk: false,
  playing: false,
  speed: 1,
  view: { scale: 1, x: 0, y: 0 },
  loadToken: 0
};

/* --------------------------------------------------------------- storage */

function lsGet(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
function lsSet(key, v) { try { window.localStorage.setItem(key, v); } catch (e) { /* ignore */ } }

function loadSettings() {
  var raw = lsGet(SETTINGS_KEY);
  var data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
  settings = C.sanitizeSettings(data);
}

function saveSettings() { lsSet(SETTINGS_KEY, JSON.stringify(settings)); }

function readWork() {
  try {
    var w = JSON.parse(lsGet(WORK_KEY) || 'null');
    return w && typeof w === 'object' && w.items ? w : null;
  } catch (e) { return null; }
}

/** Browser mode: keep every video's record in localStorage, keyed by file name.
 *  Records of videos that are not loaded right now are kept as they are. */
function writeWork() {
  var w = readWork() || { items: {} };
  w.num = S.num;
  for (var i = 0; i < S.anns.length; i++) {
    var a = S.anns[i];
    w.items[a.filename] = { fps: a.fps, fpsSource: S.items[i].fpsSource, stepFps: S.items[i].stepFps || null,
                            frames: a.frames.slice(), excluded: a.excluded };
  }
  lsSet(WORK_KEY, JSON.stringify(w));
}

/* ------------------------------------------------------------------ save */

var writing = null, writeAgain = false;

/** Folder mode: rewrite frame_timing.csv. Writes never overlap; a request that
 *  comes in during a write is folded into one more write with the latest data.
 *  createWritable() writes to a temp file and swaps it in on close (atomic). */
function writeFolderCsv() {
  if (writing) { writeAgain = true; return writing; }
  writing = (async function () {
    try {
      do {
        writeAgain = false;
        var fh = await S.dirHandle.getFileHandle(C.CSV_NAME, { create: true });
        var w = await fh.createWritable();
        await w.write(C.buildCsv(S.anns, S.num));
        await w.close();
      } while (writeAgain);
    } catch (err) {
      var msg = err && err.name === 'NotAllowedError' ? t('permissionLost')
              : t('saveFailed', { msg: (err && err.message) || err });
      showFlash(msg, true);
      toast(msg, true);
    } finally {
      writing = null;
    }
  })();
  return writing;
}

/** Save after every edit (both modes). */
function persist() {
  if (!S.anns.length) return;
  if (S.mode === 'folder') writeFolderCsv();
  else writeWork();
}

function downloadCsv() {
  if (!S.anns.length) return;
  var blob = new Blob([C.buildCsv(S.anns, S.num)], { type: 'text/csv' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = C.CSV_NAME;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ------------------------------------------------------------ file meta */

async function readSlice(file, start, end) {
  return await file.slice(start, end).arrayBuffer();
}

/** fps and frame count from the file's own header, or null. */
async function detectMeta(file, ext) {
  try {
    if (ext === 'webm' || ext === 'mkv') {
      var fps = C.parseMkvFps(await readSlice(file, 0, Math.min(file.size, 1 << 20)));
      return fps ? { fps: fps, frames: null } : null;
    }
    // ISO BMFF (mp4 / mov / m4v / …): walk the top-level boxes to `moov`.
    var pos = 0;
    while (pos + 8 <= file.size) {
      var head = await readSlice(file, pos, Math.min(file.size, pos + 16));
      var box = C.boxAt(new DataView(head), 0, head.byteLength);
      if (!box) return null;
      var size = box.size;
      if (box.type === 'moov') {
        var end = Math.min(file.size, pos + size);
        return C.parseMoov(await readSlice(file, pos + box.header, end));
      }
      if (size <= 0) return null;
      pos += size;
    }
  } catch (e) { /* unreadable header: measured later */ }
  return null;
}

/* ---------------------------------------------------------------- loading */

function extOf(name) {
  var d = name.lastIndexOf('.');
  return d < 0 ? '' : name.slice(d + 1).toLowerCase();
}

/** entries: [{ path, file }] (any order). Builds the session and resumes. */
async function startSession(mode, entries, opts) {
  opts = opts || {};
  var vids = entries.filter(function (e) { return C.hasExt(e.path, settings.exts); });
  vids.sort(function (a, b) { return C.comparePaths(a.path, b.path); });
  if (!vids.length) {
    toast(t('noVideos', { exts: settings.exts.join(' ') }), true);
    return;
  }
  toast(t('loadingVideo'));

  var token = ++S.loadToken;
  var items = [];
  for (var i = 0; i < vids.length; i++) {
    var name = vids[i].path.split('/').pop();
    var ext = extOf(name);
    var meta = await detectMeta(vids[i].file, ext);
    if (token !== S.loadToken) return;   // a newer load started meanwhile
    items.push({ path: vids[i].path, name: name, ext: ext, file: vids[i].file,
                 frames: meta && meta.frames ? meta.frames : null,
                 fps: meta && meta.fps ? meta.fps : null,
                 fpsSource: meta && meta.fps ? 'header' : null,
                 // the file's own time base, used for stepping even when the recorded fps differs (slow motion)
                 headerFps: meta && meta.fps ? meta.fps : null,
                 stepFps: null,
                 slowmo: !!(meta && meta.slowmoHint) });
  }

  // Decide N like the Python version: the existing CSV's column count when
  // resuming, else the saved default.
  var csv = opts.csvText ? C.csvRecords(opts.csvText) : null;
  var work = mode === 'browser' ? readWork() : null;
  var num = settings.num;
  var inferred = csv ? C.inferNumFromHeader(csv.header) : 0;
  if (inferred >= 1) num = Math.min(inferred, C.MAX_N);
  var workMatches = 0;
  if (!csv && work) {
    for (i = 0; i < items.length; i++) if (work.items[items[i].name]) workMatches++;
    if (workMatches && work.num >= 1) num = Math.min(work.num, C.MAX_N);
  }

  S.mode = mode;
  S.dirHandle = opts.dirHandle || null;
  S.folderName = opts.folderName || '';
  S.items = items;
  S.num = num;
  undoStack = [];
  S.anns = items.map(function (it) { return C.makeAnnotation(it.name, it.fps, num); });
  S.step = settings.step;
  S.inputBuf = null;

  var message = '';
  if (csv) {
    C.applyRecords(S.anns, csv.records, num);
    message = t('resumedCsv', { done: C.doneCount(S.anns), total: S.anns.length, num: num });
  } else if (workMatches) {
    var recs = [];
    for (i = 0; i < items.length; i++) {
      var w = work.items[items[i].name];
      if (!w) continue;
      var rec = { filename: items[i].name, fps: w.fps ? String(w.fps) : '', status: (w.excluded || w.bust) ? 'EXCLUDED' : '' };
      for (var k = 0; k < (w.frames || []).length; k++) {
        rec['frame_' + (k + 1)] = w.frames[k] === null ? '' : String(w.frames[k]);
      }
      recs.push(rec);
    }
    C.applyRecords(S.anns, recs, num);
    message = t('resumedLocal', { done: C.doneCount(S.anns), total: S.anns.length });
  }
  // fps the file did not give but the CSV / saved work did: use it, and say where it came from.
  for (i = 0; i < items.length; i++) {
    var savedStep = !csv && work && work.items[items[i].name];
    if (!items[i].headerFps && savedStep && savedStep.stepFps > 0) items[i].stepFps = savedStep.stepFps;
    if (items[i].fps || !S.anns[i].fps) continue;
    items[i].fps = S.anns[i].fps;
    var saved = !csv && work && work.items[items[i].name];
    items[i].fpsSource = saved && saved.fpsSource ? saved.fpsSource : 'csv';
  }
  var resuming = !!(csv || workMatches);
  if (message) toast(message); else hideToast();

  els.empty.hidden = true;
  els.stage.hidden = false;
  buildSlotButtons();
  syncModeLabel();
  // A file's fps is not always the capture rate (e.g. phone slow motion), so every
  // opening starts with the user checking the fps of all videos.
  openFpsConfirm(function () {
    openVideo(resuming ? C.firstPendingIndex(S.anns) : 0);
    if (mode === 'folder') persist();   // write the confirmed fps (and any new video) to the CSV
  });
}

/* ---------------------------------------------------- fps check on opening */

var fpsConfirmDone = null;
var FPS_PRESETS = [24, 25, 29.97, 30, 50, 59.94, 60, 120, 240];

function fpsSourceNote(item) {
  if (!item.fps) return t('fpscUnknown');
  var s = fpsSourceLabel(item.fpsSource);
  return item.slowmo ? s + ' — ' + t('fpscSlowmo') : s;
}

function openFpsConfirm(done) {
  fpsConfirmDone = done;
  closeOverlays();
  var fpsList = S.items.map(function (it) { return it.fps; });
  var common = C.commonFps(fpsList);
  var anySlowmo = S.items.some(function (it) { return it.slowmo; });
  var n = S.items.length;
  if (common) {
    var srcs = S.items.map(function (it) { return fpsSourceLabel(it.fpsSource); })
      .filter(function (v, i, a) { return a.indexOf(v) === i; });
    els.fpscLead.textContent = t(n === 1 ? 'fpscLeadOne' : 'fpscLeadSame',
                                 { n: n, fps: fmtFps(common), source: srcs.join(' / ') });
  } else {
    els.fpscLead.textContent = t(fpsList.some(function (f) { return !f; }) ? 'fpscLeadUnknown' : 'fpscLeadDiff', { n: n });
  }
  els.fpscSlowmo.hidden = !anySlowmo;
  els.fpscAll.value = common ? fmtFps(common) : '';
  els.fpscError.textContent = '';
  // the list: one row per video, with its own number field
  els.fpscTable.textContent = '';
  S.items.forEach(function (it, i) {
    var row = document.createElement('div');
    row.className = 'fpsc-row' + (it.slowmo ? ' warn' : '') + (it.fps ? '' : ' missing');
    var name = document.createElement('span');
    name.className = 'fpsc-name';
    name.textContent = it.path;
    var note = document.createElement('span');
    note.className = 'fpsc-note';
    note.textContent = fpsSourceNote(it);
    var input = document.createElement('input');
    input.className = 'text-input fpsc-input';
    input.type = 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.value = it.fps ? fmtFps(it.fps) : '';
    input.placeholder = t('fpscMeasureLater');
    input.dataset.index = String(i);
    input.dataset.orig = input.value;   // shown rounded; unchanged text keeps the exact fps
    input.setAttribute('aria-label', 'fps: ' + it.path);
    row.appendChild(name);
    row.appendChild(input);
    row.appendChild(note);
    els.fpscTable.appendChild(row);
  });
  // Same fps everywhere: one number is enough; the list is one click away.
  setFpscListOpen(!common || anySlowmo);
  els.fpsConfirmOverlay.hidden = false;
  els.fpscAll.focus();
  els.fpscAll.select();
}

function setFpscListOpen(open) {
  els.fpscTable.hidden = !open;
  els.fpscToggle.textContent = t(open ? 'fpscHideList' : 'fpscShowList');
  els.fpscToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function fpscRowInputs() { return Array.prototype.slice.call(els.fpscTable.querySelectorAll('.fpsc-input')); }

/** The big field sets every video at once. */
function fpscSetAll(text) {
  els.fpscAll.value = text;
  fpscRowInputs().forEach(function (inp) { inp.value = text; });
  els.fpscError.textContent = '';
}

function confirmFps(e) {
  if (e) e.preventDefault();
  var inputs = fpscRowInputs(), values = [], changed = [], bad = false;
  inputs.forEach(function (inp) {
    var text = inp.value.trim();
    var f = text === '' ? null : C.parseFps(text);
    // empty is allowed only where the fps is unknown (it is measured when opened)
    var wrong = text === '' ? !!S.items[values.length].fps : !f;
    inp.classList.toggle('invalid', wrong);
    if (wrong) bad = true;
    values.push(f);
    changed.push(text !== inp.dataset.orig);
  });
  if (bad) { els.fpscError.textContent = t('fpscInvalid'); setFpscListOpen(true); return; }
  values.forEach(function (f, i) {
    var it = S.items[i], a = S.anns[i];
    if (f === null) {                          // left empty: measured (and confirmed) when opened
      it.fps = a.fps = null;
      it.fpsSource = null;
      it.stepFps = null;
    } else if (changed[i]) {
      it.fps = a.fps = f;
      it.fpsSource = 'user';
      if (!it.headerFps) it.stepFps = f;
    }
    it.fpsConfirmed = f !== null;
  });
  els.fpsConfirmOverlay.hidden = true;
  if (S.mode === 'browser') writeWork();
  var done = fpsConfirmDone;
  fpsConfirmDone = null;
  if (done) done();
}

function initFpsConfirm() {
  var box = els.fpscPresets;
  FPS_PRESETS.forEach(function (f) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn fpsc-preset';
    b.textContent = String(f);
    b.addEventListener('click', function () { fpscSetAll(String(f)); els.fpscAll.focus(); });
    box.appendChild(b);
  });
  els.fpscAll.addEventListener('input', function () { fpscSetAll(els.fpscAll.value); });
  els.fpscToggle.addEventListener('click', function () { setFpscListOpen(els.fpscTable.hidden); });
  els.fpsConfirmForm.addEventListener('submit', confirmFps);
  // Enter in any number field confirms; the window cannot be dismissed without confirming.
  els.fpsConfirmOverlay.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') ev.preventDefault();
  });
}

async function openFolder() {
  if (window.showDirectoryPicker) {
    var dir;
    try {
      dir = await window.showDirectoryPicker({ id: 'video-frame-picker', mode: 'readwrite' });
    } catch (e) { return; }   // cancelled
    var entries = [];
    await collectFromHandle(dir, '', entries);
    var csvText = null;
    try {
      var fh = await dir.getFileHandle(C.CSV_NAME);
      csvText = await (await fh.getFile()).text();
    } catch (e) { /* no CSV yet */ }
    await startSession('folder', entries, { dirHandle: dir, folderName: dir.name, csvText: csvText });
    return;
  }
  if (supportsDirInput()) { els.dirInput.value = ''; els.dirInput.click(); return; }
  toast(t('folderUnsupported'), true);
}

async function collectFromHandle(dir, prefix, out) {
  for await (var entry of dir.values()) {
    if (entry.name.charAt(0) === '.') continue;
    var path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.kind === 'file') {
      if (C.hasExt(entry.name, settings.exts)) out.push({ path: path, file: await entry.getFile() });
    } else if (entry.kind === 'directory' && settings.recursive) {
      await collectFromHandle(entry, path, out);
    }
  }
}

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
         (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function supportsDirInput() { return 'webkitdirectory' in els.dirInput && !isIOS(); }

/** <input webkitdirectory> (Safari / Firefox desktop): read-only, so browser mode. */
function onDirInput() {
  var files = Array.prototype.slice.call(els.dirInput.files || []);
  if (!files.length) return;
  var root = (files[0].webkitRelativePath || '').split('/')[0];
  var entries = [];
  var csvFile = null;
  files.forEach(function (f) {
    var rel = (f.webkitRelativePath || f.name).split('/').slice(1).join('/');
    var depth = rel.split('/').length;
    if (rel === C.CSV_NAME) csvFile = f;
    if (depth > 1 && !settings.recursive) return;
    if (rel.split('/').some(function (p) { return p.charAt(0) === '.'; })) return;
    entries.push({ path: rel, file: f });
  });
  var go = function (csvText) {
    startSession('browser', entries, { folderName: root, csvText: csvText });
  };
  if (csvFile) csvFile.text().then(go, function () { go(null); }); else go(null);
}

function onFilesChosen(fileList) {
  var files = Array.prototype.slice.call(fileList || []);
  if (!files.length) return;
  var csvFile = null, entries = [];
  files.forEach(function (f) {
    if (/\.csv$/i.test(f.name)) csvFile = f;
    else entries.push({ path: f.name, file: f });
  });
  if (!entries.length && csvFile) { loadCsvFile(csvFile); return; }
  var go = function (csvText) { startSession('browser', entries, { csvText: csvText }); };
  if (csvFile) csvFile.text().then(go, function () { go(null); }); else go(null);
}

/** "Load CSV": resume from an earlier CSV over the videos already loaded. */
async function loadCsvFile(file) {
  if (!S.anns.length) { toast(t('csvLoadFirst'), true); return; }
  var csv = C.csvRecords(await file.text());
  var inferred = C.inferNumFromHeader(csv.header);
  if (inferred >= 1 && inferred !== S.num && inferred <= C.MAX_N &&
      window.confirm(t('csvNumConfirm', { csv: inferred, num: S.num }))) {
    C.resizeAll(S.anns, inferred);
    S.num = inferred;
    buildSlotButtons();
  }
  var matched = C.applyRecords(S.anns, csv.records, S.num);
  if (!matched) { toast(t('csvNoMatch'), true); return; }
  persist();
  toast(t('loadedCsv', { matched: matched, num: S.num }));
  openVideo(C.firstPendingIndex(S.anns));
}

/* ------------------------------------------------------------------ video */

var currentUrl = null;
var seeking = false, seekPending = false;

function curAnn() { return S.anns[S.idx]; }
function curItem() { return S.items[S.idx]; }

function openVideo(newIdx) {
  var n = S.items.length;
  if (!n) return;
  S.idx = ((newIdx % n) + n) % n;
  var a = curAnn();
  S.cur = C.startFrame(a);
  S.total = curItem().frames || 0;
  S.videoOk = false;
  S.fpsSuggestion = null;
  S.fpsReason = null;
  seeking = false;
  seekPending = false;
  if (S.playing) { S.playing = false; els.video.pause(); }
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = URL.createObjectURL(curItem().file);
  showVideoMsg(t('loadingVideo'));
  els.video.src = currentUrl;
  applySound();
  els.video.load();
  els.ghost.hidden = true;
  if (settings.ghost) { els.ghost.src = currentUrl; els.ghost.load(); }
  else els.ghost.removeAttribute('src');
  render();
}

/** fps is never guessed silently: it comes from the file header, the CSV, a
 *  measurement the user is told about, or the user. Until it is known, moving
 *  and recording are blocked and the screen says what to do. */
async function onLoadedMetadata() {
  var token = S.idx + ':' + currentUrl;
  S.videoOk = true;
  if (curAnn().fps) { fpsKnown(); return; }
  showVideoMsg(t('measuringFps'));
  var res = await measureFps(els.video);
  if (token !== S.idx + ':' + currentUrl) return;
  afterMeasure(res);
}

/** A measurement is only a suggestion: the user confirms it (or types the fps). */
function afterMeasure(res) {
  S.fpsSuggestion = res.result ? res.result.fps : null;
  S.fpsReason = res.blocked ? 'fpsReasonBlocked'
              : !res.result ? 'fpsReasonFailed'
              : res.result.reliable ? 'fpsReasonMeasured' : 'fpsReasonUnsure';
  if (curAnn().fps) hideVideoMsg(); else showVideoMsg(t('fpsMissingMsg'));
  render();
  openFpsDialog(S.fpsReason);
}

function fpsKnown() {
  var item = curItem(), a = curAnn();
  S.total = item.frames || Math.max(1, Math.round(els.video.duration * stepFps()));
  S.cur = C.moveFrame(S.cur, 0, S.total);
  hideVideoMsg();
  requestSeek();
  render();
}

/** `source` 'span' (computed from a span of known length) changes only the fps
 *  used for seconds; stepping keeps its time base. */
function setFps(fps, source) {
  var item = curItem();
  curAnn().fps = item.fps = fps;
  item.fpsSource = source;
  if (!item.headerFps && source !== 'span') item.stepFps = fps;
  persist();
  if (S.videoOk) fpsKnown(); else render();
}

function fpsReady() { return S.videoOk && !!curAnn().fps; }

/** fps that maps frame numbers to video time (stepping, playback, frame count).
 *  The file's own rate when it has one; the recorded fps (curAnn().fps) is used
 *  only for seconds, so a slow-motion clip can be recorded at its capture rate. */
function stepFps() {
  var item = curItem();
  return item.headerFps || item.stepFps || curAnn().fps;
}

function fmtFps(f) { return String(+f.toFixed(3)); }

/** Play muted for a moment and read the gaps between presented frames.
 *  Resolves { result: analyzeGaps(...) | null, blocked: true if playback was refused }. */
function measureFps(video) {
  return new Promise(function (resolve) {
    if (!video.requestVideoFrameCallback) { resolve({ result: null, blocked: false }); return; }
    var times = [], done = false, blocked = false;
    var finish = function () {
      if (done) return;
      done = true;
      video.pause();
      video.playbackRate = S.speed;
      applySound();
      var gaps = [];
      for (var i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
      resolve({ result: C.analyzeGaps(gaps), blocked: blocked && times.length < 2 });
      if (S.videoOk && curAnn() && curAnn().fps) requestSeek();
      else video.currentTime = 0;
    };
    var onFrame = function (now, md) {
      times.push(md.mediaTime);
      if (times.length >= 25) finish(); else video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
    video.muted = true;
    video.playbackRate = 1;
    video.currentTime = 0;
    var p = video.play();
    if (p && p['catch']) p['catch'](function () { blocked = true; finish(); });
    setTimeout(finish, 4000);
  });
}

/* -------------------------------------------------------------- fps dialog */

function openFpsDialog(reasonKey) {
  var a = curAnn();
  if (!a) return;
  closeOverlays();
  var reason = typeof reasonKey === 'string' ? reasonKey : a.fps ? 'fpsReasonEdit' : (S.fpsReason || 'fpsReasonFailed');
  els.fpsReason.textContent = t(reason, { name: a.filename, source: fpsSourceLabel(curItem().fpsSource),
                                         fps: a.fps ? fmtFps(a.fps) : '' });
  var suggestion = reason === 'fpsReasonEdit' ? a.fps : (S.fpsSuggestion || a.fps);
  els.fpsInput.value = suggestion ? String(+suggestion.toFixed(6)) : '';
  els.fpsSuggest.textContent = reason !== 'fpsReasonEdit' && S.fpsSuggestion ? t('fpsSuggest', { fps: fmtFps(S.fpsSuggestion) }) : '';
  els.fpsError.textContent = '';
  els.fpsMeasureBtn.disabled = !S.videoOk;
  prepareSpan();
  els.fpsOverlay.hidden = false;
  els.fpsInput.focus();
  els.fpsInput.select();
}

function closeFpsDialog() { els.fpsOverlay.hidden = true; }

function applyFpsInput(e) {
  if (e) e.preventDefault();
  var f = C.parseFps(els.fpsInput.value);
  if (!f) { els.fpsError.textContent = t('fpsInvalid'); return; }
  closeFpsDialog();
  var measured = S.fpsSuggestion && Math.abs(f - S.fpsSuggestion) < 1e-9 && !curAnn().fps;
  var fromSpan = spanFps !== null && Math.abs(f - +spanFps.toFixed(6)) < 1e-9;
  setFps(f, fromSpan ? 'span' : measured ? 'measured' : 'user');
}

/* ---- fps from a span of known length: two frames and the seconds between them.
 * The frame numbers are the file's own frames (stepping), so the result is the
 * capture rate even for slow motion. What was typed stays while the same video
 * is open, so the dialog can be closed to step to the end frame and reopened. */

var spanKey = null, spanFps = null;

function prepareSpan() {
  var key = S.idx + ':' + curAnn().filename;
  if (key !== spanKey) {
    spanKey = key;
    els.fpsSpanStart.value = '';
    els.fpsSpanEnd.value = '';
    els.fpsSpanSec.value = '';
    if (fpsReady()) {   // the first and last frame are a common case
      els.fpsSpanStart.value = '0';
      els.fpsSpanEnd.value = String(Math.max(0, S.total - 1));
    }
  }
  els.fpsSpanStartCur.disabled = els.fpsSpanEndCur.disabled = !fpsReady();
  updateSpan(false);
}

/** Recompute; when `fill`, put a valid result into the fps field. */
function updateSpan(fill) {
  var a = els.fpsSpanStart.value, b = els.fpsSpanEnd.value, sec = els.fpsSpanSec.value;
  spanFps = C.fpsFromSpan(a, b, sec);
  if (spanFps === null) {
    els.fpsSpanResult.textContent = sec.trim() === '' ? '' : t('fpsSpanBad');
    return;
  }
  var frames = Math.abs(+b - +a);
  els.fpsSpanResult.textContent = t('fpsSpanResult', { fps: fmtFps(spanFps), n: frames, sec: sec.trim() });
  if (fill) { els.fpsInput.value = String(+spanFps.toFixed(6)); els.fpsError.textContent = ''; }
}

function initFpsSpan() {
  [els.fpsSpanStart, els.fpsSpanEnd, els.fpsSpanSec].forEach(function (inp) {
    inp.addEventListener('input', function () { updateSpan(true); });
  });
  els.fpsSpanStartCur.addEventListener('click', function () { els.fpsSpanStart.value = String(S.cur); updateSpan(true); });
  els.fpsSpanEndCur.addEventListener('click', function () { els.fpsSpanEnd.value = String(S.cur); updateSpan(true); });
}

async function remeasureFps() {
  closeFpsDialog();
  if (!S.videoOk) return;
  var token = S.idx + ':' + currentUrl;
  showVideoMsg(t('measuringFps'));
  var res = await measureFps(els.video);
  if (token !== S.idx + ':' + currentUrl) return;
  afterMeasure(res);
}

function fpsSourceLabel(src) {
  return src ? t('fpsSrc_' + src) : '';
}

/** Moving or recording needs the fps: say so and ask for it. */
function needFps() {
  if (fpsReady()) return false;
  if (S.videoOk) { toast(t('fpsMissingAction'), true); openFpsDialog(); }
  return true;
}

function requestSeek() {
  if (!fpsReady()) return;
  if (seeking) { seekPending = true; return; }
  seeking = true;
  els.video.currentTime = C.frameToTime(S.cur, stepFps(), els.video.duration);
  syncGhost();
}

/* ------------------------------------------------ previous-frame overlay (o) */

function syncGhost() {
  var show = settings.ghost && fpsReady() && !S.playing && S.cur > 0;
  if (!show) { els.ghost.hidden = true; return; }
  if (!els.ghost.getAttribute('src')) { els.ghost.src = currentUrl; els.ghost.load(); }
  var target = C.frameToTime(S.cur - 1, stepFps(), els.video.duration);
  var go = function () { els.ghost.currentTime = target; els.ghost.hidden = false; };
  if (els.ghost.readyState >= 1) go();
  else els.ghost.addEventListener('loadedmetadata', go, { once: true });
}

function toggleGhost() {
  settings.ghost = !settings.ghost;
  saveSettings();
  syncGhost();
  syncToggleButtons();
}

/* ------------------------------------------------------------ sound (m) */

/** Muted unless the user turned sound on. The fps measurement mutes the video
 *  for a moment and calls this to put the choice back; #ghost stays muted. */
function applySound() { els.video.muted = !settings.sound; }

function toggleSound() {
  settings.sound = !settings.sound;
  saveSettings();
  applySound();
  syncToggleButtons();
}

/* ------------------------------------------------------- play / slow motion */

function togglePlay() {
  if (!S.anns.length || needFps()) return;
  if (S.playing) { pausePlay(); return; }
  if (S.cur >= S.total - 1) { S.cur = 0; els.video.currentTime = C.frameToTime(0, stepFps()); }
  S.playing = true;
  els.ghost.hidden = true;
  els.video.playbackRate = S.speed;
  var p = els.video.play();
  if (p && p['catch']) p['catch'](function () { S.playing = false; render(); });
  if (els.video.requestVideoFrameCallback) els.video.requestVideoFrameCallback(onPlayFrame);
  render();
}

/** While playing, follow the frame actually presented. */
function onPlayFrame(now, md) {
  if (!S.playing) return;
  S.cur = Math.min(C.frameAtTime(md.mediaTime, stepFps()), S.total - 1);
  render();
  els.video.requestVideoFrameCallback(onPlayFrame);
}

function onTimeUpdate() {   // browsers without requestVideoFrameCallback
  if (!S.playing || els.video.requestVideoFrameCallback) return;
  S.cur = Math.min(C.frameAtTime(els.video.currentTime, stepFps()), S.total - 1);
  render();
}

/** Stop and land exactly on the frame on screen, so stepping carries on from there. */
function pausePlay() {
  if (!S.playing) return;
  S.playing = false;
  els.video.pause();
  // S.cur already follows the presented frame (requestVideoFrameCallback); otherwise use the clock
  if (!els.video.requestVideoFrameCallback) {
    S.cur = Math.min(C.frameAtTime(els.video.currentTime, stepFps()), S.total - 1);
  }
  requestSeek();
  render();
}

function setSpeed(v, quiet) {
  S.speed = C.clampSpeed(v);
  els.video.playbackRate = S.speed;
  syncSpeedPanel();
  if (!quiet) toast(t('speedToast', { speed: S.speed }));
  render();
}

function changeSpeed(dir) { setSpeed(C.nextSpeed(S.speed, dir)); }

function syncSpeedPanel() {
  els.speedRange.value = String(S.speed);
  if (document.activeElement !== els.speedInput) els.speedInput.value = String(S.speed);
  Array.prototype.forEach.call(els.speedPresets.children, function (b) {
    b.classList.toggle('on', Math.abs(parseFloat(b.dataset.v) - S.speed) < 1e-9);
    b.title = t('speedLabel') + ' ' + b.textContent;
    b.setAttribute('aria-label', b.title);
  });
}

function initSpeedPanel() {
  C.SPEEDS.forEach(function (v) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn speed-preset';
    b.dataset.v = String(v);
    b.textContent = v + '×';
    b.addEventListener('click', function () { setSpeed(v, true); });
    els.speedPresets.appendChild(b);
  });
  els.speedRange.addEventListener('input', function () { setSpeed(parseFloat(els.speedRange.value), true); });
  var typed = function () {
    var v = C.parseSpeed(els.speedInput.value);
    if (v === null) { els.speedInput.value = String(S.speed); return; }
    setSpeed(v, true);
    els.speedInput.value = String(S.speed);
  };
  els.speedInput.addEventListener('change', typed);
  els.speedInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { typed(); els.speedInput.blur(); }
    if (e.key === 'Escape') { els.speedInput.value = String(S.speed); els.speedInput.blur(); }
  });
  syncSpeedPanel();
}

function toggleSpeedPanel() {
  els.speedPanel.hidden = !els.speedPanel.hidden;
  els.speedBtn.setAttribute('aria-pressed', els.speedPanel.hidden ? 'false' : 'true');
  syncSpeedPanel();
}

/* ------------------------------------------------------------------ zoom */

function applyView() {
  var v = S.view;
  els.viewport.style.transform = v.scale === 1 ? '' :
    'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.scale + ')';
  els.videoBox.classList.toggle('zoomed', v.scale > 1);
  els.zoomBadge.hidden = v.scale <= 1;
  if (v.scale > 1) els.zoomBadge.textContent = t('zoomBadge', { scale: v.scale.toFixed(1) });
}

function resetZoom() { S.view = { scale: 1, x: 0, y: 0 }; applyView(); }

function boxPoint(e) {
  var r = els.videoBox.getBoundingClientRect();
  return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2, w: r.width, h: r.height };
}

function initZoom() {
  var box = els.videoBox, pts = {}, last = null;
  var inPanel = function (e) { return e.target.closest && e.target.closest('.list-panel'); };
  box.addEventListener('wheel', function (e) {
    if (!S.anns.length || inPanel(e)) return;
    e.preventDefault();
    var p = boxPoint(e);
    S.view = C.zoomAt(S.view, Math.exp(-e.deltaY * 0.0015), p.x, p.y, p.w, p.h);
    applyView();
  }, { passive: false });
  box.addEventListener('pointerdown', function (e) {
    if (!S.anns.length || inPanel(e) || (e.target.closest && e.target.closest('.fps-link'))) return;
    pts[e.pointerId] = boxPoint(e);
    box.setPointerCapture(e.pointerId);
    last = null;
  });
  box.addEventListener('pointermove', function (e) {
    if (!pts[e.pointerId]) return;
    var p = boxPoint(e), ids = Object.keys(pts);
    if (ids.length >= 2) {                      // pinch: scale by the change in finger distance
      var other = pts[ids[0] == e.pointerId ? ids[1] : ids[0]];
      var dist = Math.hypot(p.x - other.x, p.y - other.y);
      var cx = (p.x + other.x) / 2, cy = (p.y + other.y) / 2;
      if (last) S.view = C.zoomAt(S.view, dist / last, cx, cy, p.w, p.h);
      last = dist;
    } else if (S.view.scale > 1) {              // one pointer: pan
      var q = pts[e.pointerId];
      S.view = C.clampView({ scale: S.view.scale, x: S.view.x + p.x - q.x, y: S.view.y + p.y - q.y }, p.w, p.h);
      box.classList.add('panning');
    }
    pts[e.pointerId] = p;
    applyView();
  });
  var up = function (e) { delete pts[e.pointerId]; last = null; box.classList.remove('panning'); };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('dblclick', function (e) { if (!inPanel(e)) resetZoom(); });
  window.addEventListener('resize', function () {
    var r = box.getBoundingClientRect();
    S.view = C.clampView(S.view, r.width, r.height);
    applyView();
  });
}

/* ------------------------------------------------------------- video list */

function toggleList() {
  settings.showList = !settings.showList;
  saveSettings();
  renderList();
  syncToggleButtons();
}

function renderList() {
  els.listPanel.hidden = !settings.showList || !S.anns.length;
  if (els.listPanel.hidden) return;
  var html = '';
  for (var i = 0; i < S.anns.length; i++) {
    var a = S.anns[i], st = C.status(a);
    var cls = st === 'OK' ? 'ok' : st === 'EXCLUDED' ? 'excluded' : 'todo';
    var picks = a.frames.map(function (f, k) { return '#' + (k + 1) + ':' + (f === null ? '-' : f); }).join(' ');
    html += '<button type="button" class="list-row' + (i === S.idx ? ' current' : '') + '" data-index="' + i + '">' +
            '<span class="list-num">' + (i + 1) + '</span>' +
            '<span class="list-name">' + esc(S.items[i].path) + '</span>' +
            '<span class="list-status ' + cls + '">' + esc(st === 'EXCLUDED' ? t('exclude') : (st || t('statusTodo'))) + '</span>' +
            '<span class="list-picks">' + esc(st === 'EXCLUDED' ? '' : picks) + '</span></button>';
  }
  var keepScroll = els.listBody.scrollTop;
  els.listBody.innerHTML = html;
  els.listBody.scrollTop = keepScroll;
}

function scrollListToCurrent() {
  var row = els.listBody.querySelector('.list-row.current');
  if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
}

function syncToggleButtons() {
  els.ghostBtn.setAttribute('aria-pressed', settings.ghost ? 'true' : 'false');
  els.listBtn.setAttribute('aria-pressed', settings.showList ? 'true' : 'false');
  els.soundBtn.setAttribute('aria-pressed', settings.sound ? 'true' : 'false');
  els.soundBtn.textContent = settings.sound ? '🔊' : '🔇';
}

function gotoPending(dir) {
  var i = C.nextPendingIndex(S.anns, S.idx, dir);
  if (i < 0) { toast(t('allDone')); return; }
  openVideo(i);
  scrollListToCurrent();
}

/* ------------------------------------------------------------------ undo */

var undoStack = [];
var UNDO_LIMIT = 200;

function pushUndo() {
  undoStack.push({ idx: S.idx, snap: C.snapshot(curAnn()) });
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}

function undo() {
  var e = undoStack.pop();
  if (!e || !S.anns[e.idx]) { toast(t('nothingToUndo')); return; }
  var a = S.anns[e.idx];
  C.restore(a, e.snap);
  if (a.num !== S.num) C.resize(a, S.num);   // N changed since: fit the restored record
  persist();
  if (e.idx !== S.idx) openVideo(e.idx);
  showFlash(t('undone'));
  render();
}

function onSeeked() {
  seeking = false;
  if (seekPending) { seekPending = false; requestSeek(); }
}

function onVideoError() {
  S.videoOk = false;
  showVideoMsg(t('videoError', { ext: curItem() ? curItem().ext : '?' }));
}

function showVideoMsg(text) { els.videoMsg.textContent = text; els.videoMsg.hidden = false; }
function hideVideoMsg() { els.videoMsg.hidden = true; }

/* ----------------------------------------------------------------- actions */

function showFlash(text, err) { S.flash = { text: text, err: !!err }; renderBadge(); }

function clearFlash() {
  if (S.flash) { S.flash = null; renderBadge(); }
}

function moveBy(delta) {
  if (!S.anns.length || needFps()) return;
  pausePlay();
  S.cur = C.moveFrame(S.cur, delta, S.total);
  requestSeek();
  render();
}

function seekTo(frame) {
  if (!S.anns.length || needFps()) return;
  pausePlay();
  S.cur = C.moveFrame(Math.round(frame), 0, S.total);
  requestSeek();
  render();
}

function recordSlot(n) {
  var a = curAnn();
  if (!a || needFps()) return;
  if (n > S.num) { toast(t('skipSlot', { n: n, num: S.num })); return; }
  pausePlay();   // record the frame on screen
  pushUndo();
  C.setSlot(a, n, S.cur);
  persist();
  showFlash(t('savedSlot', { n: n, frame: S.cur }));
  render();
}

function clearSlotAction(n) {
  var a = curAnn();
  if (!a) return;
  if (n > S.num) { toast(t('skipSlot', { n: n, num: S.num })); return; }
  pushUndo();
  C.clearSlot(a, n);
  persist();
  showFlash(t('savedClear', { n: n }));
  render();
}

function excludeAction() {
  var a = curAnn();
  if (!a) return;
  pushUndo();
  var on = C.toggleExclude(a);
  persist();
  showFlash(t(on ? 'savedExclude' : 'savedUnexclude'));
  render();
}

function setStep(v) {
  S.step = C.clampStep(v);
  render();
}

function manualSave() {
  if (!S.anns.length) return;
  if (S.mode === 'folder') {
    writeFolderCsv();
    showFlash(t('savedManual'));
  } else {
    writeWork();
    downloadCsv();
    showFlash(t('downloaded'));
  }
}

function promptStep() {
  var v = window.prompt(t('stepPrompt'), String(S.step));
  if (v === null) return;
  var n = parseInt(v, 10);
  if (n >= 1) setStep(n);
}

/* ---------------------------------------------------------------- render */

function esc(s) {
  return String(s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

function line(text, cls, color) {
  return '<div' + (cls ? ' class="' + cls + '"' : '') + (color ? ' style="color:' + color + '"' : '') + '>' +
         text + '</div>';
}

function render() {
  if (!S.anns.length) return;
  renderInfo();
  renderSeek();
  renderSlots();
  renderHelpPanel();
  renderBadge();
  els.stepValueBtn.textContent = S.inputBuf !== null ? S.inputBuf + '_' : String(S.step);
  els.excludeBtn.classList.toggle('on', curAnn().excluded);
  els.playBtn.textContent = S.playing ? '❚❚' : '▶';
  els.playBtn.title = t(S.playing ? 'pause' : 'play');
  els.playBtn.setAttribute('aria-label', els.playBtn.title);
  els.speedBtn.textContent = S.speed + '×';
  els.speedBtn.setAttribute('aria-pressed', els.speedPanel.hidden ? 'false' : 'true');
  renderList();
}

/** The Python version's text panel, line for line. */
function renderInfo() {
  var a = curAnn(), fps = a.fps;
  var last = Math.max(0, S.total - 1);
  var html = '';
  html += line(esc(t('progress', { i: S.idx + 1, total: S.anns.length, name: a.filename,
                                   done: C.doneCount(S.anns) })));
  var src = curItem().fpsSource;
  var fpsText = fps ? fps.toFixed(3) + (src && src !== 'header' ? ' (' + fpsSourceLabel(src) + ')' : '')
                    : t('fpsUnknown');
  // recorded fps differs from the file's time base (slow motion): say what stepping uses
  if (fps && Math.abs(stepFps() - fps) > 1e-6) fpsText += ' · ' + t('fpsStepNote', { fps: fmtFps(stepFps()) });
  html += line(esc(t('frameLine', { fps: '\u0000', cur: S.cur, last: last,
                                    time: C.fmtTime(S.cur, fps), sec: fps ? (S.cur / fps).toFixed(3) : '--' }))
               .replace('\u0000', '<span class="fps-link' + (fps ? '' : ' fps-missing') + '" id="fpsLink" title="' + esc(t('fpsEditTitle')) + '">' +
                        esc(fpsText) + '</span>'));
  if (S.inputBuf !== null) html += line(esc(t('stepTyping', { buf: S.inputBuf })), 'l-r');
  else html += line(esc(t('stepLine', { step: S.step, mult: settings.fastMult, fast: S.step * settings.fastMult })), 'l-y');
  if (a.excluded) html += line(esc(t('statusExcluded')), 'l-r');
  else {
    var pend = C.pending(a);
    if (pend.length) html += line(esc(t('pendingSlots', { list: pend.join(', '), n: pend.length })), 'l-y');
    else html += line(esc(t('statusOk')), 'l-g');
  }
  for (var i = 1; i <= S.num; i++) {
    var fr = a.frames[i - 1];
    if (fr === null) html += line(esc(t('slotMissing', { n: i })), 'l-r');
    else html += line(esc(t('slotValue', { n: i, frame: fr, time: C.fmtTime(fr, fps),
                                           sec: fps ? (fr / fps).toFixed(3) : '--' })), '', C.slotColor(i));
  }
  C.intervals(a.frames, fps).forEach(function (d) {
    html += line(esc(t('intervalLine', { from: d.from, to: d.to, frames: d.frames,
                                         sec: d.sec === null ? '--' : d.sec.toFixed(3) })), 'l-d');
  });
  els.infoPanel.innerHTML = html;
  var link = document.getElementById('fpsLink');
  if (link) link.addEventListener('click', openFpsDialog);
}

function xPct(frame) {
  return S.total > 1 ? (frame / (S.total - 1)) * 100 : 0;
}

function renderSeek() {
  var a = curAnn();
  var html = '';
  for (var i = 1; i <= S.num; i++) {
    var fr = a.frames[i - 1];
    if (fr === null) continue;
    var col = C.slotColor(i);
    html += '<div class="seek-mark" style="left:' + xPct(fr) + '%;background:' + col + '">' +
            '<span style="color:' + col + '">' + i + '</span></div>';
  }
  els.seekMarks.innerHTML = html;
  els.seekHead.style.left = xPct(S.cur) + '%';
  els.seekBar.setAttribute('aria-valuemax', String(Math.max(0, S.total - 1)));
  els.seekBar.setAttribute('aria-valuenow', String(S.cur));
}

function buildSlotButtons() {
  els.slotButtons.textContent = '';
  for (var i = 1; i <= S.num; i++) {
    var wrap = document.createElement('div');
    wrap.className = 'slot';
    wrap.style.setProperty('--slot-color', C.slotColor(i));
    var rec = document.createElement('button');
    rec.type = 'button';
    rec.className = 'btn slot-rec';
    rec.dataset.slot = String(i);
    rec.addEventListener('click', onSlotRecClick);
    var clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'btn slot-clear';
    clr.textContent = '✕';
    clr.dataset.slot = String(i);
    clr.addEventListener('click', onSlotClearClick);
    wrap.appendChild(rec);
    wrap.appendChild(clr);
    els.slotButtons.appendChild(wrap);
  }
  relabelSlotButtons();
}

function relabelSlotButtons() {
  var recs = els.slotButtons.querySelectorAll('.slot-rec');
  var clrs = els.slotButtons.querySelectorAll('.slot-clear');
  for (var i = 0; i < recs.length; i++) {
    var n = i + 1;
    recs[i].title = t('recordSlot', { n: n });
    recs[i].setAttribute('aria-label', t('recordSlot', { n: n }));
    clrs[i].title = t('clearSlot', { n: n });
    clrs[i].setAttribute('aria-label', t('clearSlot', { n: n }));
  }
}

function onSlotRecClick(e) { clearFlash(); recordSlot(parseInt(e.currentTarget.dataset.slot, 10)); }
function onSlotClearClick(e) { clearFlash(); clearSlotAction(parseInt(e.currentTarget.dataset.slot, 10)); }

function renderSlots() {
  var a = curAnn();
  var wraps = els.slotButtons.querySelectorAll('.slot');
  for (var i = 0; i < wraps.length; i++) {
    var fr = a.frames[i];
    wraps[i].classList.toggle('is-empty', fr === null);
    wraps[i].querySelector('.slot-rec').innerHTML =
      '<span>#' + (i + 1) + '</span><small>' + (fr === null ? '---' : fr) + '</small>';
  }
}

function renderHelpPanel() {
  els.helpPanel.hidden = !settings.showHelp;
  if (!settings.showHelp) return;
  var m = settings.fastMult;
  els.helpPanel.textContent = [
    '[1..N] record slot at current frame   [shift+1..N] clear slot',
    '[<-/j/,] back  [->/l/.] fwd  [g] head',
    '[shift+<-, J/<] back x' + m + '  [shift+->, L/>] fwd x' + m,
    '[-/[ ] step-1  [+/] ] step+1  [f] set step (number)',
    '[x] exclude / include  [n] next  [p] prev  [w] save',
    '[s] settings (N / shift speed)  [h] help on/off  [?] how to use',
    '[Space] play  [up/down] speed  [N/P] next/prev unfinished  [o] prev-frame overlay  [m] sound',
    '[v] video list  [wheel/pinch] zoom  [0] reset zoom  [Cmd/Ctrl+Z] undo'
  ].join('\n');
}

function renderBadge() {
  if (!S.flash) { els.savedBadge.hidden = true; return; }
  els.savedBadge.textContent = S.flash.text;
  els.savedBadge.classList.toggle('err', S.flash.err);
  els.savedBadge.hidden = false;
}

function syncModeLabel() {
  if (S.mode === 'folder') els.modeLabel.textContent = t('modeFolder', { name: S.folderName });
  else if (S.mode === 'browser') els.modeLabel.textContent = t('modeBrowser');
  else els.modeLabel.textContent = '';
  els.saveCsvBtn.disabled = !S.anns.length;
  els.loadCsvBtn.disabled = !S.anns.length;
}

var toastTimer = null;
function toast(text, err) {
  els.toast.textContent = text;
  els.toast.classList.toggle('err', !!err);
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, err ? 6000 : 3500);
}
function hideToast() { els.toast.hidden = true; }

/* -------------------------------------------------------------- seek bar */

function frameAtPointer(e) {
  var r = els.seekBar.getBoundingClientRect();
  var x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  return x * Math.max(0, S.total - 1);
}

function initSeekBar() {
  var dragging = false;
  els.seekBar.addEventListener('pointerdown', function (e) {
    if (!S.anns.length) return;
    dragging = true;
    els.seekBar.setPointerCapture(e.pointerId);
    clearFlash();
    seekTo(frameAtPointer(e));
  });
  els.seekBar.addEventListener('pointermove', function (e) { if (dragging) seekTo(frameAtPointer(e)); });
  var end = function () { dragging = false; };
  els.seekBar.addEventListener('pointerup', end);
  els.seekBar.addEventListener('pointercancel', end);
}

/* -------------------------------------------------------------- keyboard */

function anyOverlayOpen() {
  return !els.settingsPanel.hidden || !els.qrOverlay.hidden || !els.changelogOverlay.hidden ||
         !els.helpOverlay.hidden || !els.feedbackOverlay.hidden || !els.fpsOverlay.hidden ||
         !els.fpsConfirmOverlay.hidden;
}

function closeOverlays() {
  setSettingsOpen(false);
  els.qrOverlay.hidden = true;
  els.changelogOverlay.hidden = true;
  els.helpOverlay.hidden = true;
  els.feedbackOverlay.hidden = true;
  els.fpsOverlay.hidden = true;
}

function onKeyDown(e) {
  var tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z') &&
      S.anns.length && !anyOverlayOpen() && S.inputBuf === null) {
    e.preventDefault();
    undo();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  // step value entry mode (captured before everything else, like the Python version)
  if (S.inputBuf !== null) {
    e.preventDefault();
    if (e.key === 'Enter') {
      if (S.inputBuf !== '') S.step = C.clampStep(parseInt(S.inputBuf, 10));
      S.inputBuf = null;
    } else if (e.key === 'Escape') {
      S.inputBuf = null;
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      S.inputBuf = S.inputBuf.slice(0, -1);
    } else if (/^[0-9]$/.test(e.key) && S.inputBuf.length < 6) {
      S.inputBuf += e.key;
    }
    render();
    return;
  }

  if (e.key === 'Escape') { if (els.fpsConfirmOverlay.hidden) closeOverlays(); return; }
  if (e.key === '?') {
    if (tag === 'SELECT' || !els.fpsConfirmOverlay.hidden) return;   // a focused dropdown keeps its own keys
    e.preventDefault();
    openHelp();
    return;
  }
  if (anyOverlayOpen() || tag === 'SELECT') return;

  var act = C.keyAction(e);
  if (!act) return;
  if (act.type === 'settings') { e.preventDefault(); setSettingsOpen(true); return; }
  if (act.type === 'toggleList') { toggleList(); return; }
  if (act.type === 'toggleGhost') { toggleGhost(); return; }
  if (act.type === 'toggleSound') { toggleSound(); return; }
  if (act.type === 'toggleHelp') {
    settings.showHelp = !settings.showHelp;
    saveSettings();
    renderHelpPanel();
    return;
  }
  if (!S.anns.length) return;
  e.preventDefault();
  clearFlash();   // any key press clears the save badge (set again below on save)
  var big = S.step * settings.fastMult;
  switch (act.type) {
    case 'record': recordSlot(act.slot); break;
    case 'clear': clearSlotAction(act.slot); break;
    case 'fwd': moveBy(S.step); break;
    case 'back': moveBy(-S.step); break;
    case 'fastFwd': moveBy(big); break;
    case 'fastBack': moveBy(-big); break;
    case 'head': seekTo(0); break;
    case 'stepUp': setStep(S.step + 1); break;
    case 'stepDown': setStep(S.step - 1); break;
    case 'typeStep': S.inputBuf = ''; render(); break;
    case 'excluded': excludeAction(); break;
    case 'nextVideo': openVideo(S.idx + 1); break;
    case 'prevVideo': openVideo(S.idx - 1); break;
    case 'save': manualSave(); break;
    case 'play': togglePlay(); break;
    case 'speedUp': changeSpeed(1); break;
    case 'speedDown': changeSpeed(-1); break;
    case 'nextPending': gotoPending(1); break;
    case 'prevPending': gotoPending(-1); break;
    case 'zoomReset': resetZoom(); break;
  }
}

/* ------------------------------------------------------------- settings */

function setSettingsOpen(open) {
  els.settingsPanel.hidden = !open;
  els.backdrop.hidden = !open;
  els.settingsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) syncSettingsUI();
}

function currentNum() { return S.anns.length ? S.num : settings.num; }

function syncSettingsUI() {
  els.fastValue.textContent = settings.fastMult + 'x';
  els.fastNote.textContent = t('settingsFastNote', { n: settings.fastMult * 5 });
  var num = currentNum();
  els.numValue.textContent = String(num);
  var maxRec = C.maxRecordedSlot(S.anns);
  if (num < maxRec) {
    els.numHiddenNote.textContent = t('settingsNumHidden', { from: num + 1, to: maxRec, num: num });
    els.numHiddenNote.hidden = false;
  } else {
    els.numHiddenNote.hidden = true;
  }
  els.stepDefault.value = String(settings.step);
  els.extsInput.value = settings.exts.join(' ');
  els.recursiveInput.checked = settings.recursive;
}

function changeFast(d) {
  settings.fastMult = Math.max(C.MIN_FAST, Math.min(C.MAX_FAST, settings.fastMult + d));
  saveSettings();
  syncSettingsUI();
  if (S.anns.length) {
    showFlash(t('savedSettings', { num: S.num, mult: settings.fastMult }));
    render();
  }
}

/** N applies to the loaded videos at once (extra picks are stashed, not lost)
 *  and becomes the default for the next session. */
function changeNum(d) {
  var num = Math.max(C.MIN_N, Math.min(C.MAX_N, currentNum() + d));
  settings.num = num;
  saveSettings();
  if (S.anns.length && num !== S.num) {
    C.resizeAll(S.anns, num);
    S.num = num;
    buildSlotButtons();
    persist();
    showFlash(t('savedSettings', { num: S.num, mult: settings.fastMult }));
    render();
  }
  syncSettingsUI();
}

function initSettingsInputs() {
  els.fastMinus.addEventListener('click', function () { changeFast(-1); });
  els.fastPlus.addEventListener('click', function () { changeFast(1); });
  els.numMinus.addEventListener('click', function () { changeNum(-1); });
  els.numPlus.addEventListener('click', function () { changeNum(1); });
  els.stepDefault.addEventListener('change', function () {
    var v = parseInt(els.stepDefault.value, 10);
    if (v >= 1) {
      settings.step = C.clampStep(v);
      S.step = settings.step;
      saveSettings();
      render();
    }
    syncSettingsUI();
  });
  els.extsInput.addEventListener('change', function () {
    var e = C.parseExts(els.extsInput.value);
    if (e.length) { settings.exts = e; saveSettings(); }
    syncSettingsUI();
  });
  els.recursiveInput.addEventListener('change', function () {
    settings.recursive = els.recursiveInput.checked;
    saveSettings();
  });
}

/* ------------------------------------------------ common header / settings */

function readSeenVersion() { return lsGet(SEEN_VERSION_KEY); }
function writeSeenVersion() { lsSet(SEEN_VERSION_KEY, APP_VERSION); }

/** First visit ever: nothing is "new", so record the version quietly. */
function initSeenVersion() {
  if (readSeenVersion() !== null) return;
  if (lsGet(SETTINGS_KEY) === null && lsGet(WORK_KEY) === null) writeSeenVersion();
}

function syncNewsMark() {
  var hasNews = readSeenVersion() !== APP_VERSION;
  els.settingsBtn.classList.toggle('has-news', hasNews);
  els.changelogBtn.classList.toggle('has-news', hasNews);
}

function buildChangelog() {
  els.changelogList.textContent = '';
  for (var i = 0; i < CHANGELOG.length; i++) {
    var entry = CHANGELOG[i];
    var section = document.createElement('section');
    section.className = 'changelog-entry';
    var head = document.createElement('h3');
    head.className = 'changelog-version';
    head.textContent = 'v' + entry.version + ' (' + entry.date + ')';
    section.appendChild(head);
    var list = document.createElement('ul');
    for (var j = 0; j < entry.items.length; j++) {
      var li = document.createElement('li');
      li.textContent = entry.items[j][I18N.lang()] || entry.items[j].ja;
      list.appendChild(li);
    }
    section.appendChild(list);
    els.changelogList.appendChild(section);
  }
}

function openChangelog() {
  closeOverlays();
  els.changelogOverlay.hidden = false;
  els.changelogList.scrollTop = 0;
  writeSeenVersion();
  syncNewsMark();
}

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function toggleFullscreen() {
  var root = document.documentElement;
  if (fullscreenElement()) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else {
    var req = root.requestFullscreen || root.webkitRequestFullscreen;
    if (req) {
      var p = req.call(root);
      if (p && typeof p['catch'] === 'function') p['catch'](function () { /* ignore */ });
    }
  }
}

function syncFullscreenBtn() {
  var on = !!fullscreenElement();
  var label = t(on ? 'c.exitFullscreen' : 'c.fullscreen');
  els.fullscreenBtn.classList.toggle('is-fullscreen', on);
  els.fullscreenBtn.title = label;
  els.fullscreenBtn.setAttribute('aria-label', label);
}

function initFullscreen() {
  var root = document.documentElement;
  els.fullscreenBtn.hidden = !(root.requestFullscreen || root.webkitRequestFullscreen);
  els.fullscreenBtn.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenBtn);
  document.addEventListener('webkitfullscreenchange', syncFullscreenBtn);
  syncFullscreenBtn();
}

function openHelp() {
  closeOverlays();
  els.helpOverlay.hidden = false;
}

function openFeedback() {
  closeOverlays();
  els.feedbackStatus.textContent = '';
  els.feedbackStatus.className = 'feedback-status';
  els.feedbackOverlay.hidden = false;
  els.feedbackMessage.focus();
}

function setFeedbackStatus(key, kind) {
  els.feedbackStatus.textContent = t(key);
  els.feedbackStatus.className = 'feedback-status' + (kind ? ' ' + kind : '');
}

/** Post the message to the shared GAS endpoint. Sent as text/plain so the
 * browser makes a "simple" request: GAS cannot answer a CORS preflight. */
function sendFeedback(event) {
  event.preventDefault();
  var message = els.feedbackMessage.value.trim();
  if (!message) { setFeedbackStatus('c.feedbackEmpty', 'err'); return; }
  els.feedbackSend.disabled = true;
  setFeedbackStatus('c.feedbackSending', '');
  fetch(FEEDBACK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      app: APP_ID, version: APP_VERSION, lang: I18N.lang(), message: message,
      contact: els.feedbackContact.value.trim(), website: els.feedbackWebsite.value
    })
  }).then(function (res) { return res.json(); }).then(function (res) {
    if (!res || !res.ok) throw new Error(res && res.error);
    els.feedbackMessage.value = '';
    els.feedbackContact.value = '';
    setFeedbackStatus('c.feedbackThanks', 'ok');
  }).catch(function () {
    setFeedbackStatus('c.feedbackError', 'err');
  }).then(function () {
    els.feedbackSend.disabled = false;
  });
}

/** Delete everything this app keeps in the browser and start over. */
function clearSavedData() {
  if (!window.confirm(t('c.clearConfirm'))) return;
  try {
    var keys = [];
    for (var i = 0; i < window.localStorage.length; i++) {
      var k = window.localStorage.key(i);
      if (k && k.indexOf(KEY_PREFIX) === 0) keys.push(k);
    }
    keys.forEach(function (k) { window.localStorage.removeItem(k); });
  } catch (e) { /* ignore */ }
  window.location.reload();
}

/** Text that is built in JS rather than marked up with data-i18n. */
function applyLanguage() {
  els.langSelect.value = I18N.lang();
  syncFullscreenBtn();
  buildChangelog();
  syncModeLabel();
  if (els.speedPresets) syncSpeedPanel();
  relabelSlotButtons();
  els.emptyFolderNote.textContent = t(window.showDirectoryPicker ? 'emptyFolderNote' : 'emptyFolderNoteNo');
  if (!els.settingsPanel.hidden) syncSettingsUI();
  render();
}

// Quick tooltips: the browser's own `title` tooltip waits about 1-2 s, too slow for icon-only
// buttons. For a mouse pointer, show the element's `title` in our own bubble after TIP_DELAY_MS
// instead. The `title` is lifted into data-tip while hovering (so the native tooltip never
// appears) and put back on leave, so i18n.js can keep rewriting `title` on a language switch.
// Touch and pen are left alone (no hover there).
var TIP_DELAY_MS = 500;

function initQuickTips() {
  if (!document.body || typeof document.createElement !== 'function') return;  // headless test stubs
  var bubble = document.createElement('div');
  bubble.className = 'quick-tip';
  bubble.setAttribute('role', 'tooltip');
  bubble.hidden = true;
  document.body.appendChild(bubble);
  var target = null;
  var timer = 0;

  function place() {
    var r = target.getBoundingClientRect();
    var b = bubble.getBoundingClientRect();
    var left = Math.min(Math.max(8, r.left + r.width / 2 - b.width / 2), window.innerWidth - b.width - 8);
    var top = r.bottom + 6;
    if (top + b.height > window.innerHeight - 8) top = r.top - b.height - 6;  // no room below
    bubble.style.left = left + 'px';
    bubble.style.top = top + 'px';
  }

  function hide() {
    clearTimeout(timer);
    bubble.hidden = true;
    if (target) {
      // put the title back unless something (i18n) already set a fresh one
      if (!target.hasAttribute('title')) target.setAttribute('title', target.dataset.tip);
      delete target.dataset.tip;
      target = null;
    }
  }

  document.addEventListener('pointerover', function (e) {
    if (e.pointerType !== 'mouse') return;
    var el = e.target.closest('[title], [data-tip]');
    if (el === target) return;
    hide();
    if (!el || !el.getAttribute('title')) return;
    target = el;
    target.dataset.tip = target.getAttribute('title');
    target.removeAttribute('title');
    timer = setTimeout(function () {
      if (!target || !document.contains(target)) return;
      bubble.textContent = target.dataset.tip;
      bubble.hidden = false;
      place();
    }, TIP_DELAY_MS);
  });
  document.addEventListener('pointerout', function (e) {
    if (target && !target.contains(e.relatedTarget)) hide();
  });
  document.addEventListener('pointerdown', hide);
  document.addEventListener('keydown', hide);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('blur', hide);
}

/* ------------------------------------------------------------- drag & drop */

function initDrop() {
  var depth = 0;
  var hasFiles = function (e) {
    return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0;
  };
  window.addEventListener('dragenter', function (e) {
    if (!hasFiles(e)) return;
    depth++;
    els.dropHint.hidden = false;
  });
  window.addEventListener('dragleave', function () {
    depth = Math.max(0, depth - 1);
    if (!depth) els.dropHint.hidden = true;
  });
  window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    els.dropHint.hidden = true;
    var files = e.dataTransfer.files;
    // A lone CSV dropped onto loaded videos means "load this CSV".
    if (files.length === 1 && /\.csv$/i.test(files[0].name) && S.anns.length) loadCsvFile(files[0]);
    else onFilesChosen(files);
  });
}

/* ------------------------------------------------------------------ init */

function bindButton(el, fn) {
  el.addEventListener('click', function () { clearFlash(); fn(); });
}

function init() {
  ['appVersion', 'openFolderBtn', 'openFilesBtn', 'loadCsvBtn', 'saveCsvBtn', 'modeLabel',
   'filesInput', 'dirInput', 'csvInput', 'empty', 'emptyFolderBtn', 'emptyFilesBtn', 'emptyFolderNote',
   'stage', 'video', 'infoPanel', 'savedBadge', 'helpPanel', 'videoMsg',
   'seekBar', 'seekMarks', 'seekHead', 'headBtn', 'fastBackBtn', 'backBtn', 'stepDownBtn',
   'stepValueBtn', 'stepUpBtn', 'fwdBtn', 'fastFwdBtn', 'slotButtons', 'excludeBtn', 'prevVideoBtn',
   'nextVideoBtn', 'toast', 'dropHint', 'viewport', 'ghost', 'videoBox', 'zoomBadge', 'listPanel', 'listClose',
   'listBody', 'playBtn', 'speedBtn', 'speedPanel', 'speedRange', 'speedInput', 'speedPresets', 'nextPendingBtn', 'undoBtn', 'ghostBtn', 'soundBtn', 'listBtn', 'fastNote', 'fastMinus', 'fastValue', 'fastPlus',
   'numMinus', 'numValue', 'numPlus', 'numHiddenNote', 'stepDefault', 'extsInput', 'recursiveInput',
   'qrBtn', 'qrOverlay', 'qrClose', 'qrUrl', 'qrSrcUrl', 'changelogBtn', 'changelogOverlay',
   'changelogList', 'changelogClose', 'clearDataBtn', 'helpOverlay', 'helpClose',
   'feedbackOverlay', 'feedbackForm', 'feedbackMessage', 'feedbackContact', 'feedbackWebsite',
   'feedbackStatus', 'feedbackSend', 'feedbackClose',
   'fpsOverlay', 'fpsForm', 'fpsReason', 'fpsInput', 'fpsSuggest', 'fpsError', 'fpsMeasureBtn', 'fpsCancel',
   'fpsConfirmOverlay', 'fpsConfirmForm', 'fpscLead', 'fpscSlowmo', 'fpscAll', 'fpscPresets', 'fpscToggle',
   'fpscTable', 'fpscError',
   'fpsSpan', 'fpsSpanStart', 'fpsSpanEnd', 'fpsSpanSec', 'fpsSpanStartCur', 'fpsSpanEndCur', 'fpsSpanResult'
  ].forEach(function (id) { els[id] = document.getElementById(id); });
  els.settingsBtn = document.getElementById('settings-btn');
  els.settingsPanel = document.getElementById('settings-panel');
  els.settingsClose = document.getElementById('settings-close');
  els.backdrop = document.getElementById('sheet-backdrop');
  els.langSelect = document.getElementById('lang-select');
  els.fullscreenBtn = document.getElementById('fullscreen-btn');
  els.helpBtn = document.getElementById('help-btn');
  els.feedbackBtn = document.getElementById('feedback-btn');

  I18N.init(LANG_KEY, STRINGS);
  loadSettings();
  S.step = settings.step;
  S.num = settings.num;

  // loading
  var openFiles = function () { els.filesInput.value = ''; els.filesInput.click(); };
  els.openFolderBtn.addEventListener('click', openFolder);
  els.emptyFolderBtn.addEventListener('click', openFolder);
  els.openFilesBtn.addEventListener('click', openFiles);
  els.emptyFilesBtn.addEventListener('click', openFiles);
  els.filesInput.addEventListener('change', function () { onFilesChosen(els.filesInput.files); });
  els.dirInput.addEventListener('change', onDirInput);
  els.loadCsvBtn.addEventListener('click', function () { els.csvInput.value = ''; els.csvInput.click(); });
  els.csvInput.addEventListener('change', function () {
    if (els.csvInput.files[0]) loadCsvFile(els.csvInput.files[0]);
  });
  els.saveCsvBtn.addEventListener('click', function () {
    if (S.mode === 'folder') writeFolderCsv();
    downloadCsv();
  });

  // video
  els.video.addEventListener('loadedmetadata', onLoadedMetadata);
  els.video.addEventListener('seeked', onSeeked);
  els.video.addEventListener('error', onVideoError);
  els.video.addEventListener('timeupdate', onTimeUpdate);
  els.video.addEventListener('ended', function () { if (S.playing) pausePlay(); });

  // controls
  bindButton(els.headBtn, function () { seekTo(0); });
  bindButton(els.backBtn, function () { moveBy(-S.step); });
  bindButton(els.fwdBtn, function () { moveBy(S.step); });
  bindButton(els.fastBackBtn, function () { moveBy(-S.step * settings.fastMult); });
  bindButton(els.fastFwdBtn, function () { moveBy(S.step * settings.fastMult); });
  bindButton(els.stepDownBtn, function () { setStep(S.step - 1); });
  bindButton(els.stepUpBtn, function () { setStep(S.step + 1); });
  bindButton(els.stepValueBtn, promptStep);
  bindButton(els.excludeBtn, excludeAction);
  bindButton(els.prevVideoBtn, function () { openVideo(S.idx - 1); });
  bindButton(els.playBtn, togglePlay);
  bindButton(els.speedBtn, toggleSpeedPanel);
  initSpeedPanel();
  bindButton(els.nextPendingBtn, function () { gotoPending(1); });
  bindButton(els.undoBtn, undo);
  bindButton(els.ghostBtn, toggleGhost);
  bindButton(els.soundBtn, toggleSound);
  bindButton(els.listBtn, toggleList);
  els.listClose.addEventListener('click', toggleList);
  els.listBody.addEventListener('click', function (e) {
    var row = e.target.closest && e.target.closest('.list-row');
    if (row) openVideo(parseInt(row.dataset.index, 10));
  });
  initZoom();
  syncToggleButtons();
  bindButton(els.nextVideoBtn, function () { openVideo(S.idx + 1); });
  initSeekBar();
  initDrop();
  initSettingsInputs();

  // common parts
  els.appVersion.textContent = 'v' + APP_VERSION;
  els.appVersion.addEventListener('click', openChangelog);
  els.settingsBtn.addEventListener('click', function () { setSettingsOpen(els.settingsPanel.hidden); });
  els.settingsClose.addEventListener('click', function () { setSettingsOpen(false); });
  els.backdrop.addEventListener('click', function () { setSettingsOpen(false); });
  els.qrUrl.textContent = APP_URL;
  els.qrSrcUrl.textContent = SRC_URL;
  els.qrBtn.addEventListener('click', function () { setSettingsOpen(false); els.qrOverlay.hidden = false; });
  els.qrClose.addEventListener('click', function () { els.qrOverlay.hidden = true; });
  initSeenVersion();
  buildChangelog();
  syncNewsMark();
  els.changelogBtn.addEventListener('click', openChangelog);
  els.changelogClose.addEventListener('click', function () { els.changelogOverlay.hidden = true; });
  els.helpBtn.addEventListener('click', openHelp);
  els.helpClose.addEventListener('click', function () { els.helpOverlay.hidden = true; });
  els.feedbackBtn.addEventListener('click', openFeedback);
  els.feedbackForm.addEventListener('submit', sendFeedback);
  els.feedbackClose.addEventListener('click', function () { els.feedbackOverlay.hidden = true; });
  // The global key handler ignores keys typed into fields, so Esc is handled here too.
  els.feedbackOverlay.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') els.feedbackOverlay.hidden = true;
  });
  [els.qrOverlay, els.changelogOverlay, els.helpOverlay, els.feedbackOverlay, els.fpsOverlay].forEach(function (ov) {
    ov.addEventListener('click', function (event) { if (event.target === ov) ov.hidden = true; });
  });
  els.settingsPanel.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') setSettingsOpen(false);
  });
  initFpsConfirm();
  els.fpsForm.addEventListener('submit', applyFpsInput);
  els.fpsCancel.addEventListener('click', closeFpsDialog);
  els.fpsMeasureBtn.addEventListener('click', remeasureFps);
  initFpsSpan();
  els.fpsOverlay.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeFpsDialog();
  });
  initFullscreen();
  els.clearDataBtn.addEventListener('click', clearSavedData);
  els.langSelect.value = I18N.lang();
  els.langSelect.addEventListener('change', function () { I18N.set(els.langSelect.value); });
  I18N.onChange(applyLanguage);
  applyLanguage();
  syncModeLabel();

  document.addEventListener('keydown', onKeyDown);
  initQuickTips();
  window.addEventListener('pagehide', function () { if (S.mode === 'browser') writeWork(); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
