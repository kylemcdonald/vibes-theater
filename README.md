# vibes-theater

A standalone, looping "theater mode" for VoiceInk dictation recordings: each
clip plays as audio while its words fade in, synced to the word timings. The
playlist is shuffled on every page load, so it starts on a different recording
each time, and it loops forever.

Extracted from the viewer in the `vibes-only` project.

## Layout

```text
public/           the deployable static site
  index.html
  app.js          playback loop, word sync, shuffled playlist
  styles.css
  clips.json      per-clip word timings, offset to the trimmed audio
  audio/*.mp3     trimmed, mono 64 kbps MP3s
build.py          regenerates clips.json and audio/ from local source data
```

## Build

`build.py` reads the `vibes-only` viewer manifest, the level-threshold speech
regions, and the AssemblyAI/Whisper word timings (AssemblyAI preferred), trims
each enhanced-normalized WAV to its speech region with ffmpeg, transcodes it to
mono 64 kbps MP3, and offsets the word timings to match the trimmed audio. The
source paths are local to this machine.

```sh
python3 build.py
```

## Run locally

```sh
python3 -m http.server 8765 --directory public
```

## Deploy

```sh
npx wrangler pages deploy public --project-name vibes-theater
```
