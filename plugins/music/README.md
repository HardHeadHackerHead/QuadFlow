# Music

A music player in QuadFlow: your tracks from [quadslab.io/music](https://quadslab.io/music) and a
local folder, with a visualizer, lyrics, a queue and a toolbar mini player.

*Optional plugin: install it from Settings → Plugins.*

## Features

- **Now playing**: cover art, title, a seek bar made of the live spectrum (or waveform) with
  the played part in color, play/pause, previous/next, shuffle, repeat (off / all / one), a
  Visualizer on/off pill and volume.
- **Fits any tile**: one column when narrow; player | lyrics from 680 px; player | lyrics |
  up next from 940 px. The visualizer at the top grows with the tile and steps aside on short
  tiles; the cover shrinks to fit the height. Lyrics and Up next switch in the panel header;
  ⚙ opens the Library over the panel.
- **Themed by the cover**: the player takes its colors from each song's cover art and fades
  between them; the blurred cover fills the background.
- **Lyrics**: karaoke-style, with section headers (`[Verse]`, `[Chorus]`) and the sung line
  highlighted. `.lrc` lyrics are synced exactly (click a line to jump there). Lyrics without
  timestamps (like Suno's) are estimated: **click the line that is being sung** to sync the song
  from there, or nudge with −/+. The sync is remembered per song. **Follow** scrolls along.
- **Up next**: every song with its cover; click one to play it.
- **Visualizer at the top** of the player: the same visualizer as the Visualizer tile (one shared
  mode; change it in either). Click it for the next mode; on hover: previous/next mode, lyrics
  on/off and ⤢ to open the full Visualizer. The bars button next to the volume shows or hides it.
- **Visualizer tile**: full-screen, in the cover's colors, with 18 modes, each finished with a
  soft glow, a vignette and a punch-in on every beat:
  - **Spectrum**: a segmented LED analyser with peak caps and a floor reflection.
  - **Bloom**: the cover as a spinning record in a smooth spectrum ring; beats send shockwaves.
  - **Lyrics**: kinetic type: the words pop in as they are sung and the sung word glows.
  - **Mosaic**: the cover rebuilt as an isometric city of blocks rising with the spectrum.
  - **Kaleidoscope**, **Liquid** (MilkDrop-style feedback), **Warp** (hyperspace; beats jump),
    **Plasma**, **Fireworks** (rockets from a skyline, four kinds of shells),
    **Galaxy** (a tilted 3D spiral with dust lanes), **Hex Tunnel** (neon panels; the shape
    morphs), **Lava** (merging metaballs).
  - **Maze**: a first-person walk through a random maze whose walls are an equalizer, with a
    minimap of what it explored; reach the glowing exit for a new maze.
  - **Lyric Rain** (columns spell the sung line), **Life** (Conway's Game of Life seeded by the
    music), **Harmonograph** (a pen on damped pendulums; the music picks each figure),
    **Ridges** (a synthwave night), **Oscilloscope** (a CRT with spectrum trace, XY figure,
    peak frequency and tempo).
  Optional karaoke lyrics over any mode. A title card on each new song, controls when the mouse
  moves. Keys: ←/→ mode, Space play, L lyrics, A auto-change every 30 s, F or double-click full
  screen. `test/visual/build-modes.mjs` renders every mode on a synthetic song for review.
- **One player everywhere**: a tile popped out into its own window controls the same player as
  the main window (state, buttons and visualizer data are shared), instead of starting another.
- **Toolbar mini widget**: spinning cover, live bars, the title, play/pause and next. Click it to
  open the player.
- Keeps playing with the tile closed. Media keys and the OS now-playing controls work.
- Palette commands: *Music: Play / Pause*, *Next Track*, *Previous Track*, *Reload Library*, *Open Visualizer*.


## Sources

- **quadslab.io**: the public feed `https://quadslab.io/api/music` (title, artist, cover,
  lyrics, length). Audio is downloaded once and kept in the plugin's data folder (setting
  *Keep downloaded tracks*; **Clear downloads** in the Library tab removes them).
- **Local folder**: pick a folder inside your home folder in the Library tab. Plays mp3, m4a,
  aac, ogg, opus, wav, flac and webm. Lyrics come from a `.lrc` (preferred) or `.txt` file
  with the same name as the song.

- **Suno**: Library → *Add from Suno*: paste a song link (`suno.com/s/…`, `suno.com/song/…`) or
  its id. The audio and cover are downloaded from Suno's CDN into the plugin's data folder (plays
  offline); title and lyrics come from the song page (or Suno's API when signed in).

**Lyrics timing from Suno.** Suno knows when every word is sung. Sign in with a Suno session
token and *Sync lyrics*. **Sign in to Suno** opens suno.com in a QuadFlow window; after you log in,
click the **Connect QuadFlow** button the plugin adds to the page. It copies the session token to the
clipboard with a one-time marker; the plugin (which only watches the clipboard while that window
is open, for up to five minutes) picks it up, clears the clipboard and closes the window. A token
can also be pasted by hand. Then the word timings of every
song with a Suno id (songs added from Suno, and quadslab.io songs imported from Suno) are fetched,
matched to the lyric lines, and kept for good. The Lyrics tab then follows exactly, word by word.
The token is only kept in memory until QuadFlow closes. This uses Suno's unofficial internal
endpoints (`studio-api-prod.suno.com`), which may change.

## Settings

| Setting | Default | |
| --- | --- | --- |
| quadslab.io tracks | on | Load the quadslab.io feed |
| Local music folder | – | Home-relative folder with audio files |
| Keep downloaded tracks | on | Cache quadslab.io audio on disk |
| Visualizer at the top | on | The Visualizer's current mode across the top of the player |
| Seek bar | bars | The seek bar as live bars, a waveform, or a plain line |

## Permissions

- `network:quadslab.io` — the track feed.
- `network:quadslab-music.….r2.cloudflarestorage.com` — the audio and cover files (signed links).
- `fs:read:home` — the local music folder.
- `network:suno.com`, `network:cdn1.suno.ai`, `network:cdn2.suno.ai` — adding songs from Suno.
- `network:studio-api-prod.suno.com` — Suno word timings and song details (signed in only).
- `shell:open-external` — the “Open on Suno” links.
- `network:suno-data-uploads.s3.amazonaws.com` — downloads from your Suno account.
- `native:webview` — the Suno sign-in window; `clipboard:read` / `clipboard:write` — receive the
  token from it and clear the clipboard afterwards.

## How it plays

QuadFlow only plays audio from memory (`blob:`), so the plugin downloads each track (about
3–6 MB) with `ctx.http` or reads it with `ctx.fs` and plays it from a blob URL; the next track is
fetched ahead of time. Signed quadslab.io links expire after an hour; the feed is reloaded
before they do.
