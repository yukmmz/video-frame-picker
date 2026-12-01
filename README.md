# Video Frame Picker

*English / [日本語](README_ja.md)*

![Video Frame Picker demo](docs/demo.gif)

**Open the app: https://yukmmz.github.io/video-frame-picker/**

Pick **N numbered frames per video** by eye and log their **frame numbers and times** to a CSV — in the browser.
The web version of [video-frame-picker-gui](https://github.com/yukmmz/video-frame-picker-gui) (Python / OpenCV),
with the same keys and the same CSV, so the two tools can resume each other's work.

Use it whenever you need the exact time of one or more moments in a video: set N to how many moments you want per
video, step to each moment, and record it.

## Features

- Load a folder of videos (or pick files / drop them on the page); they are processed one by one in file-name order.
- Step frame by frame and record the current frame as pick #1…#N with the keys `1`…`N` (or the numbered buttons).
- Fast moves, step control, excluding unusable clips, next / previous video — all from the keyboard, with buttons and a
  seek bar for mouse and touch (iPad).
- Saves after every edit. In Chrome / Edge, **Open folder** reads and rewrites the folder's `frame_timing.csv`
  (resume where you left off); elsewhere the work is auto-saved in the browser and exported with **Save CSV**.
- Exact fps and frame count from MP4 / MOV / M4V headers; WebM / MKV are read, or measured by playing (and marked as measured); if that is not reliable you are asked to
  enter the fps — no value is ever guessed silently. Seeks land on the exact frame.
- Don't know the fps but know how many seconds lie between two frames (the clip length, a stopwatch in the picture)? Click the fps and use
  "Work it out from a known time span". For slow motion you can record at the capture rate while stepping still follows the file.
- Play and slow / fast playback (0.1–5×: slider, typed value, presets) to get near a moment; pausing lands on the exact frame shown.
- Zoom (wheel / pinch) and pan; overlay the previous frame faintly to spot the frame where something changes.
- Sound on / off (🔇 button or `m`). Muted at first; your choice is remembered.
- The time between consecutive picks (Δ) is shown on screen; a video list shows every video's status and picks.
- Undo (⌘Z / Ctrl+Z) and a jump to the next unfinished video.
- Japanese / English, full screen, and an **FB** button to send feedback to the developer.

## How to use

| Key | Action |
|---|---|
| `1` … `N` | Record the current frame as pick #k |
| `shift`+`1` … `N` | Clear pick #k |
| `→` / `l` / `.` | Forward by step frames |
| `←` / `j` / `,` | Back by step frames |
| `shift`+`→` / `L` / `>` | Fast forward (step × speed, default 3×) |
| `shift`+`←` / `J` / `<` | Fast back |
| `g` | First frame |
| `]` / `+`, `[` / `-` | Step +1 / −1 |
| `f` | Type the step (`Enter` / `Esc`) |
| `x` | Exclude this video / include it again (clears the picks) |
| `n` / `p` | Next / previous video |
| `w` | Save (folder mode) / download the CSV |
| `s` | Settings (N, fast-move speed, initial step, extensions, sub-folders) |
| `h` | Show / hide the key list over the video |
| `Space` | Play / pause |
| `↑` / `↓` | Faster / slower playback (0.1–5×; the speed button also takes a typed value) |
| `N` / `P` | Next / previous unfinished video |
| `⌘Z` / `Ctrl+Z` | Undo the last record, clear or exclude |
| `o` | Overlay the previous frame |
| `m` | Sound on / off |
| `v` | Video list |
| `0` | Reset the zoom (wheel / pinch to zoom, drag to pan) |
| `?` / `Esc` | How to use / close windows |

### Output CSV

One row per video; the columns grow with N:

```text
filename,fps,frame_1,sec_1,frame_2,sec_2,...,frame_N,sec_N,status
```

Frames start at 0, `sec_k = frame_k / fps`, `status` is `OK` (all N recorded), `EXCLUDED`, or empty (incomplete). CSVs written by the Python version load as well.
When a CSV is loaded, N defaults to its number of `frame_k` columns and the session starts at the first unfinished video.

## Run locally

```bash
git clone https://github.com/yukmmz/video-frame-picker.git
cd video-frame-picker
python3 -m http.server 8000     # then open http://localhost:8000/
node --test tests/test_core.js  # unit tests
```

## Saved data

- Videos are opened in the browser and never uploaded.
- Settings and (outside folder mode) the records are kept in this browser's `localStorage`; ⚙ → *Clear saved data* removes them.
- The only thing sent anywhere is what you write in the **FB** feedback window, when you press *Send*.

## License

MIT — see [LICENSE](LICENSE).
