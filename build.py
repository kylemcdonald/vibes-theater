#!/usr/bin/env python3
"""Build the standalone theater site from the local VoiceInk analysis data.

Reads the viewer manifest, level regions, and word timings from the vibes-only
project, trims each recording to its speech region, transcodes it to mono MP3,
and writes public/clips.json with word timings offset to the trimmed audio.
"""

import argparse
import concurrent.futures
import json
import subprocess
import sys
from pathlib import Path

VIEWER_DIR = Path("/Users/kyle/Documents/GitHub/vibes-only/viewer")
VOICEINK_DIR = Path(
    "/Users/kyle/Library/CloudStorage/Dropbox-IYOIYO/Kyle McDonald/VoiceInk"
)
AUDIO_SRC_DIR = VOICEINK_DIR / "enhanced-normalized"
ASSEMBLY_DIR = VOICEINK_DIR / "analysis" / "assemblyai"
ENRICHED_DIR = VOICEINK_DIR / "analysis" / "enriched"
PUBLIC_DIR = Path(__file__).resolve().parent / "public"
OUT_AUDIO_DIR = PUBLIC_DIR / "audio"

MP3_BITRATE = "64k"
WORD_PADDING_SECONDS = 0.0


def load_json(path):
    with open(path) as handle:
        return json.load(handle)


def normalize_words(words):
    normalized = []
    for word in words or []:
        text = str(word.get("text", "")).strip()
        start = word.get("start")
        if start is None and word.get("start_ms") is not None:
            start = word["start_ms"] / 1000
        end = word.get("end")
        if end is None and word.get("end_ms") is not None:
            end = word["end_ms"] / 1000
        if not text or start is None or end is None:
            continue
        normalized.append({"text": text, "start": float(start), "end": float(end)})
    return normalized


def pick_words(uuid):
    assembly_path = ASSEMBLY_DIR / f"{uuid}.json"
    if assembly_path.exists():
        assembly = load_json(assembly_path).get("assemblyai") or {}
        words = normalize_words(assembly.get("words"))
        if words:
            return words
    enriched_path = ENRICHED_DIR / f"{uuid}.json"
    if enriched_path.exists():
        return normalize_words(load_json(enriched_path).get("words"))
    return []


def clip_bounds(uuid, duration, levels, enriched_cache):
    regions = (levels.get("records", {}).get(uuid) or {}).get("regions") or []
    if not regions:
        enriched_path = ENRICHED_DIR / f"{uuid}.json"
        if enriched_path.exists():
            enriched = enriched_cache.setdefault(uuid, load_json(enriched_path))
            regions = (enriched.get("vad") or {}).get("speech_segments") or []
    if not regions:
        return 0.0, duration
    start = max(0.0, float(regions[0]["start"]))
    end = min(duration, float(regions[-1]["end"])) if duration else float(regions[-1]["end"])
    return start, max(start, end)


def transcode(src, dst, start, end):
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(src),
        "-ss", f"{start:.3f}", "-to", f"{end:.3f}",
        "-ac", "1", "-codec:a", "libmp3lame", "-b:a", MP3_BITRATE,
        str(dst),
    ]
    subprocess.run(cmd, check=True, capture_output=True)


def build_record(record, levels):
    uuid = record["uuid"]
    src = AUDIO_SRC_DIR / f"{uuid}.wav"
    if not src.exists():
        return None, f"missing audio: {uuid}"

    duration = float(record.get("duration_seconds") or 0)
    clip_start, clip_end = clip_bounds(uuid, duration, levels, {})
    if clip_end - clip_start < 0.2:
        return None, f"empty clip: {uuid}"

    words = []
    for word in pick_words(uuid):
        if word["end"] <= clip_start or word["start"] >= clip_end:
            continue
        offset = max(0.0, word["start"] - clip_start - WORD_PADDING_SECONDS)
        words.append([round(offset, 2), word["text"]])
    if not words:
        return None, f"no words: {uuid}"

    transcode(src, OUT_AUDIO_DIR / f"{uuid}.mp3", clip_start, clip_end)
    return {
        "id": uuid,
        "duration": round(clip_end - clip_start, 2),
        "words": words,
    }, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=8)
    args = parser.parse_args()

    manifest = load_json(VIEWER_DIR / "manifest.json")
    levels = load_json(VIEWER_DIR / "levels.json")
    records = manifest.get("records", [])
    OUT_AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    clips = []
    skipped = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures = {pool.submit(build_record, record, levels): record for record in records}
        for future in concurrent.futures.as_completed(futures):
            clip, error = future.result()
            if clip:
                clips.append(clip)
            else:
                skipped.append(error)

    clips.sort(key=lambda clip: clip["id"])
    out_path = PUBLIC_DIR / "clips.json"
    with open(out_path, "w") as handle:
        json.dump({"schema_version": 1, "count": len(clips), "clips": clips}, handle)

    print(f"wrote {len(clips)} clips to {out_path}")
    for line in skipped:
        print(f"skipped {line}", file=sys.stderr)


if __name__ == "__main__":
    main()
