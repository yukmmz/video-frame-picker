/* strings.js — version, changelog and the Japanese / English dictionary.
 * Kept apart from main.js so tests/test_core.js can check them without a DOM. */

'use strict';

/* Single source of truth for the version and the URLs. The QR images encode
 * these same URLs, and the deploy check greps APP_VERSION out of the published
 * file — so bump it here and nowhere else. */
var APP_VERSION = '1.2.0';
var APP_URL = 'https://yukmmz.github.io/video-frame-picker/';
var SRC_URL = 'https://github.com/yukmmz/video-frame-picker';
/* Shared feedback endpoint (Google Apps Script web app, one for every yukmmz.github.io app).
 * Public on purpose: it can only append a row to a sheet and post to a Discord channel. */
var FEEDBACK_URL = 'https://script.google.com/macros/s/AKfycbxFJ-rTK2e5h05r6_j0RJJu-1Fo4Or3nsAnYcnGXC2i9I8FEdOIbNaXI1BfjunkQHEP/exec';
var APP_ID = 'video-frame-picker';

/* What changed, newest first. The first entry must match APP_VERSION (tested).
 * Written for users, in both languages. */
var CHANGELOG = [
  { version: '1.2.0', date: '2026-12-01', items: [
    { ja: 'ご要望を受けて、2つのフレームの間が何秒か分かれば fps を計算できるようにしました（画面左上の fps を押し「区間の秒数から計算する」。フレームは「今のフレーム」で入れられます）',
      en: 'By request: if you know how many seconds lie between two frames, the fps can now be worked out (click the fps at the top left, then "Work it out from a known time span"; "Current frame" fills in a frame)' },
    { ja: 'スローモーション動画などで fps をファイルと違う値にしても、コマ送りはファイルどおり1コマずつ進むようにしました（秒の計算だけに入れた fps を使います）',
      en: 'When the fps is set to a different value from the file (e.g. slow motion), stepping still moves one real frame at a time; the fps you set is used for the seconds' }
  ] },
  { version: '1.1.0', date: '2026-10-12', items: [
    { ja: 'ご要望を受けて、動画の音を出せるようにしました（🔇 ボタンか m キー）。最初は今までどおり音なしで、選んだ状態は次に開いたときも残ります',
      en: 'By request: you can now turn the video sound on (the 🔇 button or the m key). It starts muted as before, and your choice is kept for next time' }
  ] },
  { version: '1.0.0', date: '2026-10-05', items: [
    { ja: '最初の公開版です。動画ごとに選んだフレームの番号と時刻を CSV に記録します（Python 版 Video Frame Picker GUI の Web 版）',
      en: 'First public release: record the frame number and time of the moments you pick in each video to a CSV (the web version of the Python Video Frame Picker GUI)' },
    { ja: '動画を開くたびに fps を確認・修正できます。再生・スロー再生、拡大、前のコマの重ね表示、区間の時間（Δ）、動画一覧、取り消しにも対応しています',
      en: 'Check and correct each video\'s fps when you open it; play and slow motion, zoom, previous-frame overlay, intervals (Δ), a video list and undo' }
  ] }
];

var HELP_JA =
  '<p>動画ごとに <b>N 個の番号付きフレーム</b>を目で見て選び、その時刻（フレーム番号と秒）を CSV に記録します。</p>' +
  '<p><b>1.</b> 「フォルダを開く」か「動画を選ぶ」で動画を読み込みます（画面に動画ファイルを落としても読み込めます）。' +
  'ファイル名の順に1本ずつ処理します。</p>' +
  '<p><b>2.</b> コマ送りで目的のフレームを出し、数字キー <kbd>1</kbd>〜<kbd>N</kbd>（または下の番号ボタン）で記録します。' +
  '例: フレーム 143 で <kbd>3</kbd> を押すと、143 を #3 に記録します。</p>' +
  '<p><b>1.5</b> 読み込むと、まず各動画の <b>fps の確認</b>が出ます。ファイルの fps は撮影時と違うことがある（スマホのスローモーションなど）ので、正しい値を確かめて「この fps で始める」を押してください。全部同じなら1つの数字、違えば動画ごとに直せます。</p>' +
  '<p><b>3.</b> 記録のたびに自動で保存します。N 個そろうと status が OK になります。</p>' +
  '<p class="hint">保存先: Chrome / Edge で「フォルダを開く」を使うと、そのフォルダの <code>frame_timing.csv</code> を読み込んで続きから再開し、' +
  '記録のたびに上書き保存します（Python 版と同じ）。それ以外のブラウザや「動画を選ぶ」では、このブラウザの中に自動保存し、' +
  'CSV は「CSV 保存」でダウンロードします。「CSV 読込」で以前の CSV から再開できます。</p>' +
  '<h3>キー操作</h3>' +
  '<table class="keys">' +
  '<tr><td><kbd>1</kbd>…<kbd>N</kbd></td><td>今のフレームを #k に記録</td></tr>' +
  '<tr><td><kbd>shift</kbd>+<kbd>1</kbd>…<kbd>N</kbd></td><td>#k を消す</td></tr>' +
  '<tr><td><kbd>→</kbd> <kbd>l</kbd> <kbd>.</kbd></td><td>step フレーム進む</td></tr>' +
  '<tr><td><kbd>←</kbd> <kbd>j</kbd> <kbd>,</kbd></td><td>step フレーム戻る</td></tr>' +
  '<tr><td><kbd>shift</kbd>+<kbd>→</kbd> <kbd>L</kbd> <kbd>&gt;</kbd></td><td>速く進む（step × 倍率）</td></tr>' +
  '<tr><td><kbd>shift</kbd>+<kbd>←</kbd> <kbd>J</kbd> <kbd>&lt;</kbd></td><td>速く戻る（step × 倍率）</td></tr>' +
  '<tr><td><kbd>g</kbd></td><td>先頭のフレームへ</td></tr>' +
  '<tr><td><kbd>]</kbd> <kbd>+</kbd> / <kbd>[</kbd> <kbd>-</kbd></td><td>step を +1 / −1</td></tr>' +
  '<tr><td><kbd>f</kbd></td><td>step を数字で入力（<kbd>Enter</kbd> 確定 / <kbd>Esc</kbd> 取消）</td></tr>' +
  '<tr><td><kbd>x</kbd></td><td>この動画を除外する（もう一度で元に戻す。記録はすべて消える）</td></tr>' +
  '<tr><td><kbd>n</kbd> / <kbd>p</kbd></td><td>次 / 前の動画</td></tr>' +
  '<tr><td><kbd>w</kbd></td><td>保存（フォルダ保存なら上書き、それ以外は CSV をダウンロード）</td></tr>' +
  '<tr><td><kbd>s</kbd></td><td>設定（N・速く動く倍率 など）</td></tr>' +
  '<tr><td><kbd>h</kbd></td><td>動画の上のキー一覧を表示 / 非表示</td></tr>' +
  '<tr><td><kbd>Space</kbd></td><td>再生 / 一時停止（止めたフレームから続けて操作できる）</td></tr>' +
  '<tr><td><kbd>↑</kbd> / <kbd>↓</kbd></td><td>再生速度を上げる / 下げる（0.1〜5倍。速度のボタンを押すと、スライダー・数字の入力・プリセットで細かく設定）</td></tr>' +
  '<tr><td><kbd>N</kbd> / <kbd>P</kbd></td><td>次 / 前の未完了の動画（OK・除外を飛ばす）</td></tr>' +
  '<tr><td><kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd></td><td>直前の記録・消去・除外を取り消す</td></tr>' +
  '<tr><td><kbd>o</kbd></td><td>1つ前のフレームを薄く重ねる（変化した瞬間を見つけやすい）</td></tr>' +
  '<tr><td><kbd>m</kbd></td><td>音あり / 音なし（最初は音なし。選んだ状態を覚える）</td></tr>' +
  '<tr><td><kbd>v</kbd></td><td>動画一覧（状態と記録。押すとその動画へ）</td></tr>' +
  '<tr><td><kbd>0</kbd></td><td>拡大を元に戻す（拡大はホイール・ピンチ、移動はドラッグ、ダブルクリックでも戻る）</td></tr>' +
  '<tr><td><kbd>?</kbd> / <kbd>Esc</kbd></td><td>この窓を開く / 窓を閉じる</td></tr>' +
  '</table>' +
  '<h3>マウス・指での操作</h3>' +
  '<p>動画の下の帯を押すとその位置へ移動します（ドラッグも可）。帯の色付きの印は記録したフレームです。' +
  '動画の上でホイール・ピンチすると拡大、ドラッグで移動します。2つ以上記録すると、記録の間の時間（Δ）が画面に出ます。' +
  '番号ボタンを押すと記録、ボタンの ✕ で消去。step の数字を押すと数字で入力できます。</p>' +
  '<h3>CSV</h3>' +
  '<p>1動画1行: <code>filename, fps, frame_1, sec_1, …, frame_N, sec_N, status</code>。' +
  'frame は 0 始まり、sec = frame / fps。status は OK（全部記録）/ EXCLUDED（除外）/ 空（未完了）。Python 版の CSV も読み込めます。</p>' +
  '<p class="hint">fps は MP4 / MOV / M4V はファイルの中身から正確に読みます。WebM / MKV は、ファイルに無ければ再生して測り、測定値であることを表示します。' +
  '測れない・値が安定しないときは、入力を求めます（勝手な値は使いません）。画面の fps を押すと直せます。ブラウザが再生できない形式（多くの AVI など）は表示できません。</p>' +
  '<h3>iPad での注意</h3>' +
  '<p class="hint">iPad では「動画を選ぶ」でファイルを選びます（フォルダは選べません）。記録はこのブラウザの中に保存されるので、' +
  '終わったら「CSV 保存」で書き出してください。</p>' +
  '<p class="hint">動画・記録はこのブラウザの中だけで扱い、どこにも送信しません。</p>';

var HELP_EN =
  '<p>For each video, pick <b>N numbered frames</b> by eye and record their times (frame number and seconds) to a CSV.</p>' +
  '<p><b>1.</b> Load videos with "Open folder" or "Choose videos" (or drop video files on the page). ' +
  'They are processed one by one in file-name order.</p>' +
  '<p><b>2.</b> Step to the frame you want and press <kbd>1</kbd>–<kbd>N</kbd> (or the numbered buttons below the video). ' +
  'E.g. at frame 143, pressing <kbd>3</kbd> records 143 as pick #3.</p>' +
  '<p><b>1.5</b> After loading, you first <b>check each video\'s fps</b>. A file\'s fps can differ from the capture rate (e.g. phone slow motion), so confirm the right value and press "Start with this fps". One number if they are all the same; otherwise fix each video.</p>' +
  '<p><b>3.</b> Every edit is saved automatically. A video becomes OK when all N picks are recorded.</p>' +
  '<p class="hint">Where it saves: in Chrome / Edge, "Open folder" reads <code>frame_timing.csv</code> in that folder, resumes from it, ' +
  'and overwrites it after every edit (like the Python version). In other browsers, or with "Choose videos", the work is saved ' +
  'inside this browser and "Save CSV" downloads the CSV. "Load CSV" resumes from an earlier CSV.</p>' +
  '<h3>Keys</h3>' +
  '<table class="keys">' +
  '<tr><td><kbd>1</kbd>…<kbd>N</kbd></td><td>Record the current frame as pick #k</td></tr>' +
  '<tr><td><kbd>shift</kbd>+<kbd>1</kbd>…<kbd>N</kbd></td><td>Clear pick #k</td></tr>' +
  '<tr><td><kbd>→</kbd> <kbd>l</kbd> <kbd>.</kbd></td><td>Forward by step frames</td></tr>' +
  '<tr><td><kbd>←</kbd> <kbd>j</kbd> <kbd>,</kbd></td><td>Back by step frames</td></tr>' +
  '<tr><td><kbd>shift</kbd>+<kbd>→</kbd> <kbd>L</kbd> <kbd>&gt;</kbd></td><td>Fast forward (step × speed)</td></tr>' +
  '<tr><td><kbd>shift</kbd>+<kbd>←</kbd> <kbd>J</kbd> <kbd>&lt;</kbd></td><td>Fast back (step × speed)</td></tr>' +
  '<tr><td><kbd>g</kbd></td><td>Jump to the first frame</td></tr>' +
  '<tr><td><kbd>]</kbd> <kbd>+</kbd> / <kbd>[</kbd> <kbd>-</kbd></td><td>Step +1 / −1</td></tr>' +
  '<tr><td><kbd>f</kbd></td><td>Type the step (<kbd>Enter</kbd> to confirm / <kbd>Esc</kbd> to cancel)</td></tr>' +
  '<tr><td><kbd>x</kbd></td><td>Exclude this video (again to include it; clears its picks)</td></tr>' +
  '<tr><td><kbd>n</kbd> / <kbd>p</kbd></td><td>Next / previous video</td></tr>' +
  '<tr><td><kbd>w</kbd></td><td>Save (overwrite in folder mode, otherwise download the CSV)</td></tr>' +
  '<tr><td><kbd>s</kbd></td><td>Settings (N, fast-move speed, …)</td></tr>' +
  '<tr><td><kbd>h</kbd></td><td>Show / hide the key list over the video</td></tr>' +
  '<tr><td><kbd>Space</kbd></td><td>Play / pause (carry on from the frame where it stops)</td></tr>' +
  '<tr><td><kbd>↑</kbd> / <kbd>↓</kbd></td><td>Faster / slower playback (0.1–5×; click the speed button for a slider, a typed value and presets)</td></tr>' +
  '<tr><td><kbd>N</kbd> / <kbd>P</kbd></td><td>Next / previous unfinished video (skips OK and excluded)</td></tr>' +
  '<tr><td><kbd>⌘</kbd>/<kbd>Ctrl</kbd>+<kbd>Z</kbd></td><td>Undo the last record, clear or exclude</td></tr>' +
  '<tr><td><kbd>o</kbd></td><td>Overlay the previous frame faintly (to spot the moment something changes)</td></tr>' +
  '<tr><td><kbd>m</kbd></td><td>Sound on / off (muted at first; your choice is remembered)</td></tr>' +
  '<tr><td><kbd>v</kbd></td><td>Video list (status and picks; click to go there)</td></tr>' +
  '<tr><td><kbd>0</kbd></td><td>Reset the zoom (zoom with the wheel or a pinch, pan by dragging, double-click also resets)</td></tr>' +
  '<tr><td><kbd>?</kbd> / <kbd>Esc</kbd></td><td>Open this window / close windows</td></tr>' +
  '</table>' +
  '<h3>Mouse and touch</h3>' +
  '<p>Press (or drag) the bar under the video to jump there; its colored ticks are the recorded picks. ' +
  'Use the wheel or a pinch on the video to zoom and drag to pan. With two or more picks, the time between them (Δ) is shown. ' +
  'Tap a numbered button to record, its ✕ to clear. Tap the step number to type a value.</p>' +
  '<h3>CSV</h3>' +
  '<p>One row per video: <code>filename, fps, frame_1, sec_1, …, frame_N, sec_N, status</code>. ' +
  'Frames start at 0; sec = frame / fps. status is OK (all recorded) / EXCLUDED / empty (incomplete). CSVs from the Python version load too.</p>' +
  '<p class="hint">fps is read exactly from MP4 / MOV / M4V files. For WebM / MKV it is measured by playing when the file does not say, and marked as measured. ' +
  'If it cannot be measured reliably you are asked to enter it (no value is ever guessed silently). Click the fps on screen to correct it. Formats the browser cannot play (most AVI files) cannot be shown.</p>' +
  '<h3>On iPad</h3>' +
  '<p class="hint">On iPad, use "Choose videos" (folders cannot be picked). The work is saved inside this browser, so export it with "Save CSV" when you are done.</p>' +
  '<p class="hint">Videos and records stay in this browser and are never uploaded.</p>';

var STRINGS = {
  ja: {
    'c.settings': '設定', 'c.close': '閉じる', 'c.language': '言語', 'c.share': '共有',
    'c.showQr': 'QR コードを表示', 'c.changelog': '更新履歴', 'c.showChangelog': '表示',
    'c.otherApps': '他のアプリ', 'c.openPortal': 'アプリ一覧を開く', 'c.data': 'データ',
    'c.clearData': '保存データを消す', 'c.fullscreen': '全画面表示', 'c.exitFullscreen': '全画面を終了', 'c.help': '使い方',
    'c.feedback': 'フィードバックを送る', 'c.feedbackLead': 'ご意見・ご要望・不具合の報告をお寄せください。',
    'c.feedbackMessage': 'フィードバックの内容', 'c.feedbackPlaceholder': '使ってみた感想、困ったこと、ほしい機能など',
    'c.feedbackContact': '連絡先（任意・返信がほしい場合）',
    'c.feedbackNote': '送信を押したときに、書いた内容とアプリ名・バージョン・表示言語だけを開発者に送ります。',
    'c.feedbackSend': '送信', 'c.feedbackSending': '送信中…', 'c.feedbackThanks': '送信しました。ありがとうございます！',
    'c.feedbackEmpty': '内容を入力してください。', 'c.feedbackError': '送信できませんでした。時間をおいてもう一度お試しください。',
    'c.clearConfirm': 'このブラウザに保存されている、このアプリのデータ（ブラウザ内に自動保存した記録・設定）をすべて消して初期状態に戻します。\nフォルダに保存した CSV は消えません。元に戻せません。よろしいですか？',
    help: HELP_JA,

    openFolder: 'フォルダを開く', openFolderTitle: '動画の入ったフォルダを開く（Chrome / Edge ではフォルダの CSV に直接保存）',
    openFiles: '動画を選ぶ', openFilesTitle: '動画ファイルを選ぶ（記録はブラウザ内に保存）',
    loadCsv: 'CSV 読込', loadCsvTitle: '以前の CSV を読み込んで続きから再開',
    saveCsv: 'CSV 保存', saveCsvTitle: 'CSV をダウンロード',
    emptyTitle: '動画を読み込んでください',
    emptyLead: '動画ごとに N 個のフレームを選び、時刻を CSV に記録します。',
    emptyDrop: 'ここに動画ファイルを落としても読み込めます。',
    emptyFolderNote: 'Chrome / Edge の「フォルダを開く」は、フォルダの frame_timing.csv を読んで再開し、記録のたびに上書きします。',
    emptyFolderNoteNo: 'このブラウザはフォルダへの直接保存に対応していません。記録はブラウザ内に自動保存し、「CSV 保存」で書き出します。',

    modeFolder: 'フォルダに保存: {name}/frame_timing.csv',
    modeBrowser: 'ブラウザ内に自動保存（CSV 保存で書き出し）',
    progress: '[{i}/{total}] {name}   [done {done}/{total} videos]',
    frameLine: 'fps={fps}   frame {cur}/{last}   t={time} ({sec}s)',
    fpsUnknown: '未設定（ここを押して入力）',
    fpscTitle: '動画の fps を確認してください',
    fpscLeadOne: 'この動画の fps は {fps} です（{source}）。正しければそのまま始めてください。',
    fpscLeadSame: '{n} 本の動画すべてで fps は {fps} でした（{source}）。正しければそのまま始めてください。',
    fpscLeadDiff: '{n} 本の動画で fps が違います。動画ごとに確かめてください。',
    fpscLeadUnknown: 'fps が分からない動画があります。分かれば入力してください（空欄のままなら、開いたときに再生して測り、確認を求めます）。',
    fpscSlowmoNote: 'スローモーションで撮った動画のようです（印の付いた動画）。ファイルの fps は再生用の値で、撮影時の fps とは違います。スマホの写真アプリなどで見られる撮影時の fps（例: 120, 240）を入力してください。',
    fpscSlowmo: 'スローモーションの可能性（ファイルの値は再生用）',
    fpscUnknown: '不明（開いたときに測定）',
    fpscMeasureLater: '測定',
    fpscAllLabel: '全動画の fps',
    fpscShowList: '動画ごとに見る・直す ▾',
    fpscHideList: '動画ごとの一覧を閉じる ▴',
    fpscWhy: 'ファイルに書かれた fps が撮影時の fps と違うことがあります（スマホのスローモーションなど）。秒は「フレーム番号 ÷ fps」で計算するので、ここで正しい値にしてください。あとから画面左上の fps を押しても直せます。',
    fpscStart: 'この fps で始める',
    fpscInvalid: '赤枠の欄に 0 より大きい数を入力してください。',
    fpsReasonMeasured: '「{name}」は、ファイルに fps が書かれていないため、再生して測りました。正しければ「この fps を使う」を押してください。',
    fpsTitle: 'fps（1秒あたりのフレーム数）',
    fpsReasonFailed: '「{name}」は、ファイルに fps が書かれておらず、再生して測ることもできませんでした。fps を入力してください。',
    fpsReasonUnsure: '「{name}」は、ファイルに fps が書かれていません。再生して測りましたが、値が安定しなかったため自動では使いません。下の候補を確かめるか、正しい値を入力してください。',
    fpsReasonBlocked: '「{name}」は、ファイルに fps が書かれていません。ブラウザが自動再生を止めたため測れませんでした。「再生して測る」を押すか、fps を入力してください。',
    fpsReasonEdit: '「{name}」の fps は {fps}（{source}）です。違う場合は正しい値を入力してください。',
    fpsHelp: '撮影したカメラの設定（例: 29.97 / 30 / 59.94 / 60 / 120 / 240）や、動画の情報（ffprobe・メディア情報アプリなど）で確かめられます。fps が決まるまで、コマ送りと記録はできません。',
    fpsPlaceholder: '例: 59.94',
    fpsSuggest: '測定した候補: {fps}',
    fpsInvalid: '0 より大きい数を入力してください。',
    fpsMeasure: '再生して測る',
    fpsApply: 'この fps を使う',
    fpsMissingMsg: 'fps が分かりません。画面左上の fps を押して入力してください。',
    fpsMissingAction: 'fps が未設定のため、移動・記録ができません。fps を入力してください。',
    fpsSrc_header: 'ファイルの情報', fpsSrc_csv: 'CSV の値', fpsSrc_measured: '測定値', fpsSrc_user: '手入力',
    fpsSrc_span: '区間から計算',
    fpsSpanTitle: '区間の秒数から計算する',
    fpsSpanHelp: '2つのフレームの間が何秒か分かれば（動画の最初と最後の間の長さ、画面に映ったストップウォッチなど）、fps を計算できます。フレームを選ぶときは、この窓を閉じてコマ送りし、画面左上の fps を押して戻ってきてください。入れた値は残っています。',
    fpsSpanStart: '始まりのフレーム',
    fpsSpanEnd: '終わりのフレーム',
    fpsSpanSec: 'その間の秒数',
    fpsSpanSecPlaceholder: '例: 0.5',
    fpsSpanCur: '今のフレーム',
    fpsSpanResult: '{n} コマ ÷ {sec} 秒 = {fps} fps（上の欄に入れました。コマ送りはファイルの刻みのままです）',
    fpsSpanBad: '始まりと終わりに違うフレーム番号（0 以上の整数）を、秒数に 0 より大きい数を入れてください。',
    fpsStepNote: 'コマ送りは {fps} fps',
    stepLine: 'step = {step} frame(s)   shift = x{mult} ({fast} frames)',
    stepTyping: 'step = {buf}_  (入力中… Enter=確定 / Esc=取消)',
    statusExcluded: 'status: 除外（EXCLUDED）',
    statusOk: 'status: OK（全部記録済み）',
    pendingSlots: '未記録: {list}（残り {n}）',
    slotMissing: '#{n}: ---  (未記録)',
    slotValue: '#{n}: frame {frame}  t={time} ({sec}s)',
    saved: 'SAVED',
    savedSlot: 'SAVED  #{n} = {frame}',
    savedClear: 'SAVED  #{n} を消去',
    savedExclude: 'SAVED  除外',
    savedUnexclude: 'SAVED  除外を解除',
    savedManual: 'SAVED（手動）',
    savedSettings: 'SAVED  設定: N={num}  倍率={mult}x',
    downloaded: 'CSV をダウンロードしました',
    skipSlot: '#{n} は N={num} の範囲外です',
    videoError: 'この動画はブラウザで再生できません（形式: {ext}）。n / p で他の動画へ。',
    loadingVideo: '読み込み中…',
    measuringFps: 'fps を測定中…',
    noVideos: '動画が見つかりませんでした（拡張子: {exts}）。',
    resumedCsv: 'frame_timing.csv から再開しました（処理済み {done}/{total}、N={num}）',
    resumedLocal: '前回の記録を読み込みました（処理済み {done}/{total}）',
    loadedCsv: 'CSV を読み込みました（{matched} 本が一致、N={num}）',
    csvNoMatch: 'CSV の filename が、読み込んだ動画と1本も一致しませんでした。',
    csvLoadFirst: '先に動画を読み込んでください。',
    csvNumConfirm: 'この CSV は N={csv} で書かれています。N={csv} に切り替えて読み込みますか？\n（キャンセルすると N={num} のまま、重なる列だけ読みます）',
    saveFailed: '保存できませんでした: {msg}',
    permissionLost: 'フォルダへの書き込みが許可されていません。もう一度「フォルダを開く」を押してください。',
    stepPrompt: 'step（1回で動くフレーム数）を入力してください',
    folderUnsupported: 'このブラウザはフォルダを開けません。「動画を選ぶ」を使ってください。',

    play: '再生 / 一時停止（Space）', pause: '一時停止（Space）',
    speedTitle: '再生速度（↑ / ↓、押すと細かく設定）',
    speedLabel: '再生速度',
    nextPending: '次の未完了の動画（N）',
    undo: '取り消し（⌘Z / Ctrl+Z）',
    ghost: '1つ前のフレームを重ねて表示（o）',
    sound: '音あり / 音なし（m）',
    listTitle: '動画一覧（v）',
    allDone: 'ほかに未完了の動画はありません。',
    nothingToUndo: '取り消せる操作はありません。',
    undone: 'UNDO',
    intervalLine: 'Δ #{from}→#{to}: {frames} frames = {sec} s',
    zoomBadge: '×{scale}（0 で戻す）',
    speedToast: '再生速度 {speed}×',
    statusTodo: '未完了',
    back: '戻る', fwd: '進む', fastBack: '速く戻る', fastFwd: '速く進む', head: '先頭へ',
    stepDown: 'step −1', stepUp: 'step +1', stepEdit: 'step を入力',
    recordSlot: '#{n} に記録', clearSlot: '#{n} を消す',
    exclude: '除外', excludeTitle: 'この動画を除外する（記録を消し、CSV の status を EXCLUDED にする）／もう一度押すと元に戻す（x）',
    prevVideo: '前の動画', nextVideo: '次の動画', seek: '再生位置',
    fpsEditTitle: 'fps を手で直す',

    settingsFast: 'shift+方向の倍率',
    settingsFastNote: 'step × 倍率 フレーム動く（例: step 5 → {n}）',
    settingsNum: 'N（1動画の記録数）',
    settingsNumNote: 'キーで記録できるのは 1〜9',
    settingsNumHidden: '#{from}〜#{to} は N={num} の間は隠れますが、この画面を開いている間は残っています（N を戻すと復元）。',
    settingsStep: 'step の初期値',
    settingsExts: '読み込む拡張子',
    settingsRecursive: 'サブフォルダも探す',
    minus: '減らす', plus: '増やす'
  },
  en: {
    'c.settings': 'Settings', 'c.close': 'Close', 'c.language': 'Language', 'c.share': 'Share',
    'c.showQr': 'Show QR codes', 'c.changelog': 'Changelog', 'c.showChangelog': 'Show',
    'c.otherApps': 'Other apps', 'c.openPortal': 'Open app list', 'c.data': 'Data',
    'c.clearData': 'Clear saved data', 'c.fullscreen': 'Full screen', 'c.exitFullscreen': 'Exit full screen', 'c.help': 'How to use',
    'c.feedback': 'Send feedback', 'c.feedbackLead': 'Comments, requests and bug reports are welcome.',
    'c.feedbackMessage': 'Your feedback', 'c.feedbackPlaceholder': 'What you liked, what was hard, what you would like to see…',
    'c.feedbackContact': 'Contact (optional, if you would like a reply)',
    'c.feedbackNote': 'Only what you write, plus the app name, version and display language, is sent to the developer when you press Send.',
    'c.feedbackSend': 'Send', 'c.feedbackSending': 'Sending…', 'c.feedbackThanks': 'Sent. Thank you!',
    'c.feedbackEmpty': 'Please write something first.', 'c.feedbackError': 'Could not send. Please try again later.',
    'c.clearConfirm': 'This deletes everything this app has saved in this browser (records auto-saved in the browser, settings) and starts over.\nCSV files saved in a folder are not touched. This cannot be undone. Continue?',
    help: HELP_EN,

    openFolder: 'Open folder', openFolderTitle: 'Open a folder of videos (Chrome / Edge save straight to the folder\'s CSV)',
    openFiles: 'Choose videos', openFilesTitle: 'Choose video files (work is saved in the browser)',
    loadCsv: 'Load CSV', loadCsvTitle: 'Load an earlier CSV and resume',
    saveCsv: 'Save CSV', saveCsvTitle: 'Download the CSV',
    emptyTitle: 'Load some videos',
    emptyLead: 'Pick N frames per video and record their times to a CSV.',
    emptyDrop: 'You can also drop video files here.',
    emptyFolderNote: 'In Chrome / Edge, "Open folder" reads the folder\'s frame_timing.csv to resume and overwrites it after every edit.',
    emptyFolderNoteNo: 'This browser cannot save into a folder. Work is auto-saved in the browser; export it with "Save CSV".',

    modeFolder: 'Saving to folder: {name}/frame_timing.csv',
    modeBrowser: 'Auto-saved in this browser (export with Save CSV)',
    progress: '[{i}/{total}] {name}   [done {done}/{total} videos]',
    frameLine: 'fps={fps}   frame {cur}/{last}   t={time} ({sec}s)',
    fpsUnknown: 'not set (click here to enter)',
    fpscTitle: 'Check the videos\' fps',
    fpscLeadOne: 'This video\'s fps is {fps} ({source}). If that is right, just start.',
    fpscLeadSame: 'All {n} videos have an fps of {fps} ({source}). If that is right, just start.',
    fpscLeadDiff: 'The fps differs among the {n} videos. Please check each one.',
    fpscLeadUnknown: 'Some videos do not state their fps. Enter it if you know it (left empty, it is measured by playing when the video is opened, and you are asked to confirm).',
    fpscSlowmoNote: 'Some videos look like slow-motion recordings (marked). Their stored fps is the playback rate, not the capture rate. Enter the capture fps shown by your phone\'s photo app (e.g. 120, 240).',
    fpscSlowmo: 'possibly slow motion (stored value is the playback rate)',
    fpscUnknown: 'unknown (measured when opened)',
    fpscMeasureLater: 'measure',
    fpscAllLabel: 'fps for all videos',
    fpscShowList: 'Show / edit each video ▾',
    fpscHideList: 'Hide the list ▴',
    fpscWhy: 'The fps written in a file can differ from the capture rate (e.g. phone slow motion). Seconds are frame ÷ fps, so set the right value here. You can also fix it later by clicking the fps at the top left.',
    fpscStart: 'Start with this fps',
    fpscInvalid: 'Enter a number greater than 0 in the fields marked red.',
    fpsReasonMeasured: '"{name}" does not state its fps, so it was measured by playing. If it is right, press "Use this fps".',
    fpsTitle: 'fps (frames per second)',
    fpsReasonFailed: '"{name}" does not state its fps, and it could not be measured by playing. Please enter the fps.',
    fpsReasonUnsure: '"{name}" does not state its fps. It was measured by playing, but the result was not stable, so it is not used automatically. Check the suggestion below or enter the right value.',
    fpsReasonBlocked: '"{name}" does not state its fps, and the browser blocked playback, so it could not be measured. Press "Measure by playing" or enter the fps.',
    fpsReasonEdit: 'The fps of "{name}" is {fps} ({source}). Enter the right value if it is wrong.',
    fpsHelp: 'Check the camera setting (e.g. 29.97 / 30 / 59.94 / 60 / 120 / 240) or the video\'s info (ffprobe, a media-info app, …). Stepping and recording stay off until the fps is set.',
    fpsPlaceholder: 'e.g. 59.94',
    fpsSuggest: 'Measured suggestion: {fps}',
    fpsInvalid: 'Enter a number greater than 0.',
    fpsMeasure: 'Measure by playing',
    fpsApply: 'Use this fps',
    fpsMissingMsg: 'The fps is unknown. Click the fps at the top left to enter it.',
    fpsMissingAction: 'The fps is not set, so you cannot move or record. Please enter the fps.',
    fpsSrc_header: 'from the file', fpsSrc_csv: 'from the CSV', fpsSrc_measured: 'measured', fpsSrc_user: 'entered',
    fpsSrc_span: 'from a span',
    fpsSpanTitle: 'Work it out from a known time span',
    fpsSpanHelp: 'If you know how many seconds lie between two frames (the length from the first to the last frame, a stopwatch in the picture, …), the fps can be worked out. To pick a frame, close this window, step to it, and click the fps at the top left to come back. What you typed is kept.',
    fpsSpanStart: 'Start frame',
    fpsSpanEnd: 'End frame',
    fpsSpanSec: 'Seconds between',
    fpsSpanSecPlaceholder: 'e.g. 0.5',
    fpsSpanCur: 'Current frame',
    fpsSpanResult: '{n} frames ÷ {sec} s = {fps} fps (put in the field above; stepping still follows the file)',
    fpsSpanBad: 'Enter two different frame numbers (whole numbers from 0) and seconds greater than 0.',
    fpsStepNote: 'stepping at {fps} fps',
    stepLine: 'step = {step} frame(s)   shift = x{mult} ({fast} frames)',
    stepTyping: 'step = {buf}_  (typing… Enter=OK / Esc=cancel)',
    statusExcluded: 'status: EXCLUDED',
    statusOk: 'status: OK (all slots recorded)',
    pendingSlots: 'pending slots: {list}  ({n} left)',
    slotMissing: '#{n}: ---  (missing)',
    slotValue: '#{n}: frame {frame}  t={time} ({sec}s)',
    saved: 'SAVED',
    savedSlot: 'SAVED  slot #{n} = {frame}',
    savedClear: 'SAVED  slot #{n} cleared',
    savedExclude: 'SAVED  excluded',
    savedUnexclude: 'SAVED  included again',
    savedManual: 'SAVED  (manual)',
    savedSettings: 'SAVED  settings: N={num}  shift={mult}x',
    downloaded: 'CSV downloaded',
    skipSlot: 'slot #{n} is outside N={num}',
    videoError: 'The browser cannot play this video (format: {ext}). Use n / p to move on.',
    loadingVideo: 'Loading…',
    measuringFps: 'Measuring fps…',
    noVideos: 'No videos found (extensions: {exts}).',
    resumedCsv: 'Resumed from frame_timing.csv (processed {done}/{total}, N={num})',
    resumedLocal: 'Restored your earlier work (processed {done}/{total})',
    loadedCsv: 'CSV loaded ({matched} videos matched, N={num})',
    csvNoMatch: 'No filename in the CSV matches the loaded videos.',
    csvLoadFirst: 'Load the videos first.',
    csvNumConfirm: 'This CSV was written with N={csv}. Switch to N={csv} and load it?\n(Cancel keeps N={num} and reads only the overlapping columns.)',
    saveFailed: 'Could not save: {msg}',
    permissionLost: 'Writing to the folder is not allowed. Press "Open folder" again.',
    stepPrompt: 'Enter the step (frames moved per press)',
    folderUnsupported: 'This browser cannot open folders. Use "Choose videos".',

    play: 'Play / pause (Space)', pause: 'Pause (Space)',
    speedTitle: 'Playback speed (↑ / ↓; click for more)',
    speedLabel: 'Playback speed',
    nextPending: 'Next unfinished video (N)',
    undo: 'Undo (⌘Z / Ctrl+Z)',
    ghost: 'Overlay the previous frame (o)',
    sound: 'Sound on / off (m)',
    listTitle: 'Video list (v)',
    allDone: 'No other unfinished video.',
    nothingToUndo: 'Nothing to undo.',
    undone: 'UNDO',
    intervalLine: 'Δ #{from}→#{to}: {frames} frames = {sec} s',
    zoomBadge: '×{scale} (0 to reset)',
    speedToast: 'Playback speed {speed}×',
    statusTodo: 'to do',
    back: 'Back', fwd: 'Forward', fastBack: 'Fast back', fastFwd: 'Fast forward', head: 'First frame',
    stepDown: 'Step −1', stepUp: 'Step +1', stepEdit: 'Type the step',
    recordSlot: 'Record as #{n}', clearSlot: 'Clear #{n}',
    exclude: 'Exclude', excludeTitle: 'Exclude this video (clears its picks; CSV status EXCLUDED) / press again to include it (x)',
    prevVideo: 'Previous video', nextVideo: 'Next video', seek: 'Position',
    fpsEditTitle: 'Correct the fps by hand',

    settingsFast: 'Shift+direction speed',
    settingsFastNote: 'moves step × speed frames (e.g. step 5 → {n})',
    settingsNum: 'N (picks per video)',
    settingsNumNote: 'keys reach slots 1–9',
    settingsNumHidden: 'Picks #{from}–#{to} are hidden while N={num}, but kept while this page stays open (raise N to restore them).',
    settingsStep: 'Initial step',
    settingsExts: 'Extensions to load',
    settingsRecursive: 'Also search sub-folders',
    minus: 'Decrease', plus: 'Increase'
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { APP_VERSION: APP_VERSION, CHANGELOG: CHANGELOG, STRINGS: STRINGS, APP_ID: APP_ID,
                     FEEDBACK_URL: FEEDBACK_URL, APP_URL: APP_URL, SRC_URL: SRC_URL };
}
