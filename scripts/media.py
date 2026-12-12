"""Build the English voice, captions and final 1080p cut from real browser frames."""

import argparse
import asyncio
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import textwrap
import wave

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".local" / "media"
VOICE = WORK / "voice"
DOCS = ROOT / "docs"
FPS = 24
SAMPLE_RATE = 24_000
SAMPLES_PER_FRAME = SAMPLE_RATE // FPS
VOICE_NAME = "en-US-AriaNeural"


def command(*args, cwd=WORK):
    return subprocess.run(
        [str(arg) for arg in args], cwd=cwd, capture_output=True,
        text=True, encoding="utf-8", errors="replace", check=True,
    )


def timecode(seconds, separator=","):
    millis = round(seconds * 1000)
    hours, rest = divmod(millis, 3_600_000)
    mins, rest = divmod(rest, 60_000)
    secs, ms = divmod(rest, 1000)
    return f"{hours:02}:{mins:02}:{secs:02}{separator}{ms:03}"


def ass_time(seconds):
    cs = round(seconds * 100)
    hours, cs = divmod(cs, 360_000)
    mins, cs = divmod(cs, 6000)
    secs, cs = divmod(cs, 100)
    return f"{hours}:{mins:02}:{secs:02}.{cs:02}"


def scene_copy():
    script = (ROOT / "DEMO-SCRIPT.md").read_text("utf-8")
    pattern = r"^## (\d{2}) / (.+)\n\n(.+?)\n\n> (.+)$"
    result = [
        {"id": n, "title": title, "screen": action, "text": speech}
        for n, title, action, speech in re.findall(pattern, script, re.M)
    ]
    if len(result) != 7:
        raise ValueError("The demo script must contain all seven filmed scenes.")
    return result


async def speak(scene):
    import edge_tts

    stem = VOICE / scene["id"]
    mp3 = stem.with_suffix(".mp3")
    boundaries = []
    try:
        with mp3.open("wb") as output:
            request = edge_tts.Communicate(
                scene["text"], VOICE_NAME, rate="+0%", boundary="SentenceBoundary"
            )
            async for part in request.stream():
                if part["type"] == "audio":
                    output.write(part["data"])
                elif part["type"] == "SentenceBoundary":
                    boundaries.append({
                        "start": part["offset"] / 10_000_000,
                        "end": (part["offset"] + part["duration"]) / 10_000_000,
                        "text": part["text"],
                    })
    except Exception as exc:
        # Upstream diagnostics may include service query strings.
        raise RuntimeError(f"Edge TTS failed for scene {scene['id']} ({type(exc).__name__}).") from None
    if not boundaries or mp3.stat().st_size < 1000:
        raise ValueError(f"Edge TTS returned incomplete media for scene {scene['id']}.")
    wav = stem.with_suffix(".wav")
    command("ffmpeg", "-v", "error", "-y", "-i", mp3, "-ar", SAMPLE_RATE,
            "-ac", "1", "-c:a", "pcm_s16le", wav)
    return wav, boundaries


async def voice():
    VOICE.mkdir(parents=True, exist_ok=True)
    wheel_dir = WORK / "python"
    if wheel_dir.is_dir():
        sys.path.insert(0, str(wheel_dir))
    total_samples = 0
    scenes = scene_copy()
    with wave.open(str(WORK / "narration.wav"), "wb") as output:
        output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", "not compressed"))
        for scene in scenes:
            wav, captions = await speak(scene)
            with wave.open(str(wav), "rb") as audio:
                speech_samples = audio.getnframes()
                pcm = audio.readframes(speech_samples)
            lead = int(0.45 * SAMPLE_RATE)
            minimum = lead + speech_samples + int(0.60 * SAMPLE_RATE)
            length = math.ceil(minimum / SAMPLES_PER_FRAME) * SAMPLES_PER_FRAME
            output.writeframes(b"\0\0" * lead + pcm + b"\0\0" * (length - lead - speech_samples))
            start = total_samples / SAMPLE_RATE
            total_samples += length
            scene.update(start=start, end=total_samples / SAMPLE_RATE)
            scene["captions"] = [
                {"start": start + 0.45 + item["start"],
                 "end": min(scene["end"], start + 0.45 + item["end"] + 0.12),
                 "text": item["text"]}
                for item in captions
            ]
    duration = total_samples / SAMPLE_RATE
    if not 0 < duration <= 150:
        raise ValueError("The narrated script exceeded its time limit.")
    metadata = {"voice": VOICE_NAME, "duration": duration, "scenes": scenes}
    (WORK / "timing.json").write_text(json.dumps(metadata, indent=2), "utf-8")
    write_captions(scenes, duration)
    print(f"Edge TTS generated {len(scenes)} scenes, {duration:.3f} seconds.")


def write_captions(scenes, duration):
    # A reserved lower caption strip keeps every product value unobscured.
    ass = [
        "[Script Info]", "ScriptType: v4.00+", "PlayResX: 1920", "PlayResY: 1080",
        "WrapStyle: 2", "ScaledBorderAndShadow: yes", "", "[V4+ Styles]",
        "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,"
        "BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,"
        "BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
        "Style: Speech,Segoe UI,38,&H00F3F6F3,&H00FFFFFF,&H00000000,&H00000000,"
        "0,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1",
        "Style: Section,Segoe UI,26,&H00BAEDB0,&H00FFFFFF,&H00000000,&H00000000,"
        "-1,0,0,0,100,100,0.5,0,1,0,0,4,0,0,0,1",
        "Style: Credit,Segoe UI,20,&H00C6D3C7,&H00FFFFFF,&H00000000,&H00000000,"
        "0,0,0,0,100,100,0,0,1,0,0,4,0,0,0,1",
        "", "[Events]", "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text",
        f"Dialogue: 0,0:00:00.00,{ass_time(duration)},Credit,,0,0,0,,"
        r"{\pos(58,1037)}Powered by CoinGecko",
    ]
    srt = []
    for scene in scenes:
        ass.append(
            f"Dialogue: 0,{ass_time(scene['start'])},{ass_time(scene['end'])},Section,,0,0,0,,"
            + r"{\pos(58,1003)}" + scene["title"].upper()
        )
        for index, caption in enumerate(scene["captions"]):
            following = scene["captions"][index + 1:index + 2]
            end = min(caption["end"], following[0]["start"]) if following else caption["end"]
            start, words = caption["start"], caption["text"]
            wrapped = textwrap.wrap(words, width=78, break_long_words=False, break_on_hyphens=False)
            if len(wrapped) > 2:
                raise ValueError("A subtitle must fit in two lines.")
            ass.append(
                f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Speech,,0,0,0,,"
                + r"{\pos(415,1020)}" + r"\N".join(wrapped)
            )
            srt.append(f"{len(srt)+1}\n{timecode(start)} --> {timecode(end)}\n"
                       + "\n".join(wrapped) + "\n")
    (WORK / "captions.ass").write_text("\n".join(ass) + "\n", "utf-8")
    (WORK / "captions.srt").write_text("\n".join(srt), "utf-8")


def render():
    timeline = json.loads((WORK / "timing.json").read_text("utf-8"))
    capture = json.loads((WORK / "record.json").read_text("utf-8"))
    duration = timeline["duration"]
    if abs(duration - capture["duration"]) > 0.05 or capture["frames"] < 10:
        raise ValueError("Browser frames and speech timeline must agree before encoding.")
    DOCS.mkdir(exist_ok=True)
    target = DOCS / "demo.mp4"
    filters = (
        "scale=1920:960:flags=lanczos,setsar=1,fps=24,"
        "pad=1920:1080:0:0:color=0x17221D,"
        "drawbox=x=0:y=960:w=iw:h=3:color=0x67BA87:t=fill,"
        "drawbox=x=365:y=983:w=2:h=75:color=0x4C6658:t=fill,ass=captions.ass"
    )
    command("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0",
            "-i", "frames.ffconcat", "-i", "narration.wav", "-i", "captions.srt",
            "-map", "0:v:0", "-map", "1:a:0", "-map", "2:s:0", "-vf", filters,
            "-af", "loudnorm=I=-16:TP=-1.5:LRA=9", "-t", f"{duration:.6f}",
            "-c:v", "libx264", "-threads", "4", "-preset", "medium", "-crf", "16",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "144k", "-ar", "48000",
            "-c:s", "mov_text", "-metadata:s:s:0", "language=eng",
            "-metadata:s:a:0", "language=eng", "-metadata", "title=WalletReceipt",
            "-movflags", "+faststart", target)
    data = json.loads(command("ffprobe", "-v", "error", "-show_format",
                              "-show_streams", "-of", "json", target).stdout)
    streams = {stream["codec_type"]: stream for stream in data["streams"]}
    video, audio, subtitle = (streams[name] for name in ("video", "audio", "subtitle"))
    actual = float(data["format"]["duration"])
    assert (video["codec_name"], video["width"], video["height"]) == ("h264", 1920, 1080)
    assert video["avg_frame_rate"] == f"{FPS}/1" and abs(actual - duration) < 0.15
    assert actual <= 160 and audio["codec_name"] == "aac" and subtitle["codec_name"] == "mov_text"
    assert audio["tags"]["language"] == "eng" and subtitle["tags"]["language"] == "eng"
    level = command("ffmpeg", "-hide_banner", "-i", target, "-vn", "-sn",
                    "-af", "volumedetect", "-f", "null", "-").stderr
    mean_db = float(re.search(r"mean_volume:\s*([-\d.]+) dB", level).group(1))
    if mean_db <= -38:
        raise ValueError("The voice track is unexpectedly quiet.")
    # Decode the complete video, then save representative frames for inspection.
    command("ffmpeg", "-v", "error", "-xerror", "-i", target, "-sn", "-f", "null", "-")
    inspection_offsets = [3.8, 12.2, 6.4, 5.6, 6.5, 9.5, 6.2]
    for scene, offset in zip(timeline["scenes"], inspection_offsets):
        timestamp = min(scene["start"] + offset, scene["end"] - 0.5)
        command("ffmpeg", "-v", "error", "-y", "-ss", f"{timestamp:.3f}",
                "-i", target, "-frames:v", "1", "-update", "1", WORK / f"review-{scene['id']}.jpg")
    result = {
        "verifiedUtc": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "file": "docs/demo.mp4", "dimensions": [1920, 1080], "durationSeconds": actual,
        "video": video["codec_name"], "frameRate": FPS, "audio": audio["codec_name"],
        "narration": f"Microsoft Edge TTS {VOICE_NAME}", "meanVolumeDb": mean_db,
        "captionTrack": "eng / mov_text", "burnedInCaptions": True,
        "sourceBrowserFrames": capture["frames"], "fullDecode": "ok",
        "scenes": [{"startSeconds": round(s["start"], 3), "title": s["title"]} for s in timeline["scenes"]],
    }
    (DOCS / "media-check.json").write_text(json.dumps(result, indent=2) + "\n", "utf-8")
    print(f"Validated {target.name}: {actual:.3f} s, 1920x1080, H.264 + AAC + English subtitles.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("step", choices=["voice", "render"])
    choice = parser.parse_args().step
    for name in ("TMP", "TEMP", "TMPDIR"):
        os.environ[name] = str(WORK / "temp")
    os.environ["XDG_CACHE_HOME"] = str(WORK / "cache")
    (WORK / "temp").mkdir(parents=True, exist_ok=True)
    try:
        asyncio.run(voice()) if choice == "voice" else render()
    except subprocess.CalledProcessError as error:
        sys.exit(f"{Path(error.cmd[0]).name} failed with code {error.returncode}: {error.stderr[-700:]}")
