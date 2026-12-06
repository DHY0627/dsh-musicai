# dsh-musicai

A DeepSeek Harness feature bundle that turns the **right sidebar** into a
`.musicai` music editor: a piano roll with keys on the left and note blocks on
the right, BPM and time signature controls, several instruments, Web Audio
preview, and a score file that both you and the AI can edit.

![MusicAI piano roll](docs/preview.svg)

## Where it appears

1. Click the right-sidebar control in the conversation header to expand the
   right column.
2. On the guide page, pick the **MusicAI** capsule. It opens a `musicai` tab;
   the capsule stays available on the guide for the next open.

## What the panel does today

- **No file open yet**: the panel lists `.musicai` files in the session
  workspace, opens one, opens a path you type, or creates a new one by name (the
  extension is added for you). Broken files stay listed and are marked instead of
  aborting the list. Reopening the panel restores the file you had open last, if
  it still exists.
- **Editing**: 61 piano keys (C2–C7) with emphasized C keys on the left, a
  bar/beat ruler above the grid. Press an empty cell to add a note, drag a note to
  move it (multi-selection moves together), drag its right edge to change the
  duration, double-click or press Delete to remove. Ctrl+drag marquee-selects,
  Ctrl+C/V copy and paste, Ctrl+Z / Ctrl+Shift+Z undo and redo, arrow keys nudge
  the selection. An inspector edits the exact start, duration, pitch and velocity
  of the selection, so notes can be timed numerically as well as by dragging.
- **Tracks**: add note tracks or audio tracks, rename, pick an instrument (piano,
  electric piano, organ, strings, guitar, bass, synth lead, synth pad, flute,
  brass, bell, pluck, drums), set volume, mute, remove. Notes are colored by
  instrument so tracks read apart at a glance.
- **Voices**: piano, strings, organ, guitar, bass, flute, brass, bell and pluck
  are played from real instrument samples shipped in `assets/samples`
  (nearest-sample pitch mapping, looped for sustaining instruments); synth lead,
  synth pad, electric piano and drums are synthesized with Web Audio. If a
  sample cannot be loaded the engine silently falls back to synthesis, so a
  track never goes silent.
- **Length**: the timeline grows automatically as notes move past the last bar
  and can also be extended by +4 bars, up to 4096 bars.
- **Zoom**: Ctrl+wheel zooms the timeline (8–240 px per beat); the wheel alone
  scrolls, Shift+wheel scrolls sideways, and the scrollbars stay visible.
- **Audio tracks**: point a track at an mp3/wav/ogg/m4a/aac/flac/webm file in
  the workspace, set its start beat, duration and gain; the lane draws the
  waveform and playback mixes it with the notes.
- **Preview**: play the whole score or from the playhead, optionally looping;
  dragging the playhead seeks, and Space / Esc play and stop. Clicking a key
  previews that pitch on the active instrument. The panel says so instead of
  failing when the browser exposes no AudioContext.
- **Saving**: manual save and "save as" to any workspace path, plus debounced
  autosave; bumping the bar count is undoable. The panel polls the file and
  reloads when its version moved under it (for example after an AI edit); a
  conflicting save fetches the newer file and offers reload or overwrite.
- **Export MP3**: the panel renders the whole score offline in the browser
  (Web Audio `OfflineAudioContext`), uploads the WAV to the Host, and the Host
  transcodes it with ffmpeg next to the `.musicai` file (`song.musicai` →
  `song.mp3`). Progress shows on the button. ffmpeg is looked up as
  `FFMPEG_PATH`, `ffmpeg` on `PATH`, `D:\ffmpeg\bin`, `C:\ffmpeg\bin`,
  `%ProgramFiles%\ffmpeg\bin`, `%LOCALAPPDATA%\dsh-musicai\bin`, and is
  downloaded once (npm mirror tgz, then a GitHub release) when none of those
  exist. Downloads go through system `curl`/PowerShell because Node's bundled
  roots do not trust interception certificates.

## Score file

A `.musicai` file is UTF-8 JSON:

```json
{
  "format": "dsh-musicai",
  "version": 2,
  "title": "Untitled",
  "bpm": 120,
  "beatsPerBar": 4,
  "bars": 8,
  "tracks": [
    {
      "id": "t1",
      "name": "Lead",
      "kind": "notes",
      "instrument": "piano",
      "volume": 0.8,
      "muted": false,
      "notes": [{ "id": "n1", "pitch": 60, "start": 0, "dur": 1, "velocity": 0.8 }]
    },
    {
      "id": "t2",
      "name": "Backing",
      "kind": "audio",
      "volume": 0.8,
      "muted": false,
      "audio": { "path": "demo.wav", "offset": 0, "duration": 0, "gain": 1 }
    }
  ]
}
```

`pitch` is MIDI (36–96), `start`/`dur` are beats, `velocity` is 0–1, `bars` 1–128,
`beatsPerBar` 2/3/4/6, `offset`/`duration` are beats (`duration: 0` plays the whole
file). Writes are version-checked, so a stale save or a second editor gets `409`
instead of overwriting silently. Scores are read through the state-validating
parser, which falls back field by field on malformed input rather than discarding
the whole file.

## Letting the AI edit the score

The Host half exposes a `musicai` tool so the agent can read and write the same
file the panel has open:

| Action | Arguments | Result |
| --- | --- | --- |
| `list` | — | `.musicai` files in the workspace with title, BPM, bars, track count. |
| `read` | `path` | `path`, `version` and the validated score. |
| `create` | `path`, `title`, `bpm`, `beatsPerBar`, `bars`, `instrument` | Creates a file (never overwrites). |
| `write` | `path`, `score`, `baseVersion` | Validates with the same parser, writes with a version check, returns the new version. |

Because reads, writes and the panel all go through the same parser and version
checks, an AI edit and a browser edit cannot silently clobber each other.

## Files

| File | Role |
| --- | --- |
| `cordis.patch.yml` | Inserts the Host row. |
| `index.js` | Host half: `/musicai/api/*` routes, audio streaming, MP3 export jobs, and the `musicai` tool. |
| `score.js` | `.musicai` parser, validator, serializer, instrument table and instrument colors. |
| `ffmpeg.js` | Finds ffmpeg (env, PATH, common dirs, plugin cache), downloads it when missing, and converts WAV → MP3. |
| `client.js` | Registers the right-sidebar page type and its piano-roll body. |
| `locale/*.json` | Plugin Manager display metadata and detail document paths. |
| `icon.svg` | Original icon: a gradient note with a sparkle. |
| `docs/DETAIL.md`, `docs/DETAIL.zh.md` | Detail pages: one feature image each. |
| `docs/preview.svg` | Text-free feature illustration shared by both detail pages. |

## Discovery path

The type registers through the public two-stage path only:
`ctx.sidebarRightTabs.register(definition)` for the type, then the keyed
`sidebar.right.pane.tab` slot for the body, both keyed by the implementation id
`dsh-musicai`. The guide capsule is declared in the definition; the Sidebar's
kit calls `openTab` when the capsule is picked.

File access goes through same-origin routes on the Host web server
(`GET /musicai/api/files`, `GET /musicai/api/file`, `GET /musicai/api/audio`,
`POST /musicai/api/create`, `POST /musicai/api/save`, `POST /musicai/api/export`)
because the workspace-files service is read-only; the routes resolve the session
workspace through `sessions` + `sandboxPolicy`, refuse paths outside it under
normal policies, and stream audio bytes from the session workspace for waveform
display and playback.

## Install

```powershell
# from the DeepSeek Harness profile, via the Plugin Manager
plugin_manager install_bundle("D:\git\dsh-musicai")
```

Restart or reload the Web UI afterwards, then open the right-sidebar guide and
pick **MusicAI**.

## License

MIT — see [LICENSE](LICENSE). The bundled instrument samples come from
`nbrosowsky/tonejs-instruments` (samples CC-BY 3.0, upstream VSCO2 / Iowa /
Karoryfer); attribution and per-file sources are listed in
`assets/samples/NOTICE.md`.

