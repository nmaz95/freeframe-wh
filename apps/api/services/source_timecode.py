"""The timecode embedded in an uploaded file.

A cut exported from part of a longer timeline starts at that part's timecode,
and the export writes it into the file (`timecode` tag on the video stream or
the container). Comments are timed from the start of the file, so this is what
places them on the timeline the file came from: the player shows it, the EDL
export starts from it, and the DaVinci Resolve panel puts markers by it.

Read once per file and kept in `MediaFile.start_timecode`:

- NULL: not read yet (uploaded before the column existed, or the read failed).
- `NOT_EMBEDDED` (empty string): read, and the file carries no timecode.
- `HH:MM:SS:FF`, or `HH:MM:SS;FF` for drop-frame.
"""
import json
import logging
import re
import subprocess
from types import SimpleNamespace
from typing import Optional

from packages.transcoder.input_policy import upload_input_args

from . import comment_export, s3_service

log = logging.getLogger(__name__)

START_TC_RE = re.compile(r"^\d{2}[:;]\d{2}[:;]\d{2}[:;]\d{2}$")

# What `MediaFile.start_timecode` holds for a file that was read and has none.
NOT_EMBEDDED = ""

# Stands in for a frame-rate spec when a file's rate is unknown: the probe only
# uses it to refuse a frame number no timecode could hold.
_LOOSEST_TIMEBASE = SimpleNamespace(timebase=120)


def timebase_spec(fps: Optional[float]):
    """The spec to validate a file's timecode against, whatever its rate."""
    return (comment_export.snap_fps(fps) if fps else None) or _LOOSEST_TIMEBASE


def start_timecode_is_valid(start_tc: str, spec) -> bool:
    if not START_TC_RE.fullmatch(start_tc):
        return False
    hh, mm, ss, ff = (int(part) for part in re.split(r"[:;]", start_tc))
    return hh <= 23 and mm < 60 and ss < 60 and ff < spec.timebase


def probe_source_timecode(media_file, spec) -> Optional[str]:
    """The timecode embedded in `media_file`'s raw master, or None.

    `media_file` only needs `id` and `s3_key_raw`; None on any failure."""
    raw_key = getattr(media_file, "s3_key_raw", None)
    if not isinstance(raw_key, str) or not raw_key:
        return None

    try:
        source_url = s3_service.generate_internal_presigned_get_url(raw_key, expires_in=300)
        result = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                *upload_input_args(),
                "-show_entries",
                "stream=codec_type:stream_tags=timecode:format_tags=timecode",
                "-of",
                "json",
                source_url,
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
    except Exception as exc:
        log.warning(
            "Could not probe embedded timecode for media file %s (%s)",
            getattr(media_file, "id", None),
            type(exc).__name__,
        )
        return None

    if result.returncode != 0:
        log.warning(
            "ffprobe exited with status %s for media file %s",
            result.returncode,
            getattr(media_file, "id", None),
        )
        return None

    try:
        probe_data = json.loads(result.stdout)
    except (json.JSONDecodeError, TypeError):
        log.warning(
            "ffprobe returned invalid JSON for media file %s",
            getattr(media_file, "id", None),
        )
        return None

    if not isinstance(probe_data, dict):
        return None

    candidates = []
    streams = probe_data.get("streams")
    if isinstance(streams, list):
        for stream in streams:
            if not isinstance(stream, dict) or stream.get("codec_type") != "video":
                continue
            tags = stream.get("tags")
            if isinstance(tags, dict) and isinstance(tags.get("timecode"), str):
                candidates.append(tags["timecode"])

    format_data = probe_data.get("format")
    if isinstance(format_data, dict):
        tags = format_data.get("tags")
        if isinstance(tags, dict) and isinstance(tags.get("timecode"), str):
            candidates.append(tags["timecode"])

    return next(
        (candidate for candidate in candidates if start_timecode_is_valid(candidate, spec)),
        None,
    )
