"""`media_files.start_timecode`: read once by the transcode or the backfill,
then served to the player with the version and with a share link's stream."""
import json
import subprocess
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from apps.api.models.asset import FileType, MediaFile
from apps.api.schemas.asset import MediaFileResponse
from apps.api.schemas.auth import PreferencesUpdate


def _probe(timecode):
    tags = {"timecode": timecode} if timecode else {}
    return subprocess.CompletedProcess(
        ["ffprobe"], 0,
        json.dumps({"streams": [{"codec_type": "video", "tags": tags}], "format": {}}),
        "",
    )


def _row(start_timecode):
    return MediaFile(
        id=uuid.uuid4(), version_id=uuid.uuid4(), file_type=FileType.video,
        original_filename="reel.mov", mime_type="video/quicktime", file_size_bytes=1,
        s3_key_raw="raw/reel.mov", fps=25.0, start_timecode=start_timecode,
    )


# ── What the player is told ───────────────────────────────────────────────────

def test_the_version_carries_its_files_timecode():
    assert MediaFileResponse.model_validate(_row("01:02:30:00")).start_timecode == "01:02:30:00"


def test_unread_and_absent_both_reach_the_player_as_null():
    assert MediaFileResponse.model_validate(_row(None)).start_timecode is None
    assert MediaFileResponse.model_validate(_row("")).start_timecode is None
    assert _row("").source_timecode is None
    assert _row("01:00:00;02").source_timecode == "01:00:00;02"


# ── The transcode ─────────────────────────────────────────────────────────────

@patch("apps.api.services.source_timecode.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
def test_the_transcode_keeps_the_timecode_it_finds(_):
    from apps.api.tasks.transcode_tasks import _record_start_timecode

    media = SimpleNamespace(id=uuid.uuid4(), s3_key_raw="raw/reel.mov", fps=25.0, start_timecode=None)
    with patch("subprocess.run", return_value=_probe("01:02:30:00")):
        _record_start_timecode(media)
    assert media.start_timecode == "01:02:30:00"


@patch("apps.api.services.source_timecode.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
def test_the_transcode_marks_a_file_without_timecode_as_read(_):
    from apps.api.tasks.transcode_tasks import _record_start_timecode

    media = SimpleNamespace(id=uuid.uuid4(), s3_key_raw="raw/reel.mov", fps=25.0, start_timecode=None)
    with patch("subprocess.run", return_value=_probe(None)):
        _record_start_timecode(media)
    assert media.start_timecode == ""


def test_a_failing_read_never_fails_the_transcode():
    from apps.api.tasks.transcode_tasks import _record_start_timecode

    media = SimpleNamespace(id=uuid.uuid4(), s3_key_raw="raw/reel.mov", fps=25.0, start_timecode=None)
    with patch(
        "apps.api.services.source_timecode.probe_source_timecode",
        side_effect=RuntimeError("storage is down"),
    ):
        _record_start_timecode(media)
    # Still "not read yet", so the backfill or the first request tries again.
    assert media.start_timecode is None


# ── The backfill ──────────────────────────────────────────────────────────────

def _backfill_db(rows):
    db = MagicMock()
    q = db.query.return_value
    q.join.return_value = q
    q.filter.return_value = q
    q.all.return_value = rows
    return db


@patch("apps.api.services.source_timecode.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
def test_backfill_reads_each_unread_video_once(_):
    from apps.api.tasks.transcode_tasks import backfill_media_start_timecode

    with_tc, without = uuid.uuid4(), uuid.uuid4()
    db = _backfill_db([(with_tc, "raw/a.mov", 25.0), (without, "raw/b.mp4", None)])

    with patch("apps.api.tasks.transcode_tasks.SessionLocal", return_value=db), \
         patch("subprocess.run", side_effect=[_probe("01:02:30:00"), _probe(None)]):
        result = backfill_media_start_timecode.apply().get()

    assert result == {"with_timecode": 1, "without": 1}
    written = [c.args[0] for c in db.query.return_value.update.call_args_list]
    assert written == [{MediaFile.start_timecode: "01:02:30:00"}, {MediaFile.start_timecode: ""}]
    db.close.assert_called_once()


# ── The saved choice ──────────────────────────────────────────────────────────

def test_player_time_is_a_known_preference():
    body = PreferencesUpdate(player_time={"format": "timecode", "origin": "zero"})
    assert body.model_dump(exclude_unset=True) == {
        "player_time": {"format": "timecode", "origin": "zero"},
    }


def test_player_time_refuses_values_the_player_does_not_have():
    import pytest
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        PreferencesUpdate(player_time={"format": "timecode", "origin": "sideways"})
    with pytest.raises(ValidationError):
        PreferencesUpdate(player_time={"format": "timecode", "origin": "zero", "extra": 1})
