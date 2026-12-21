"""GET /assets/{id}/versions/{vid}/source-timecode: the file's own start timecode."""
import json
import subprocess
import uuid
from unittest.mock import MagicMock, patch

from apps.api.models.asset import AssetType


def _asset():
    a = MagicMock()
    a.id = uuid.uuid4()
    a.asset_type = AssetType.video
    a.deleted_at = None
    return a


def _version():
    v = MagicMock()
    v.id = uuid.uuid4()
    v.deleted_at = None
    return v


def _media(fps=25.0, start_timecode=None):
    m = MagicMock()
    m.id = uuid.uuid4()
    m.fps = fps
    # None: not read from the file yet, so the endpoint reads it.
    m.start_timecode = start_timecode
    m.s3_key_raw = "raw/p/a/v/reel.mov"
    return m


def _probe(timecode):
    tags = {"timecode": timecode} if timecode else {}
    return subprocess.CompletedProcess(
        ["ffprobe"], 0,
        json.dumps({"streams": [{"codec_type": "video", "tags": tags}], "format": {}}),
        "",
    )


def _get(client, auth_headers, asset, version):
    return client.get(
        f"/assets/{asset.id}/versions/{version.id}/source-timecode", headers=auth_headers,
    )


@patch("apps.api.routers.comments.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
@patch("apps.api.routers.comments.require_asset_access")
def test_returns_the_timecode_the_file_starts_at(_, __, client, mock_db, auth_headers):
    asset, version = _asset(), _version()
    mock_db.first.side_effect = [asset, version, _media()]

    with patch("subprocess.run", return_value=_probe("01:02:30:00")) as run:
        r = _get(client, auth_headers, asset, version)

    assert r.status_code == 200
    assert r.json() == {"start_timecode": "01:02:30:00", "fps": 25.0}
    assert run.call_args.args[0][0] == "ffprobe"


@patch("apps.api.routers.comments.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
@patch("apps.api.routers.comments.require_asset_access")
def test_a_file_without_timecode_answers_null_not_an_error(_, __, client, mock_db, auth_headers):
    asset, version = _asset(), _version()
    mock_db.first.side_effect = [asset, version, _media()]

    with patch("subprocess.run", return_value=_probe(None)):
        r = _get(client, auth_headers, asset, version)

    assert r.status_code == 200
    assert r.json() == {"start_timecode": None, "fps": 25.0}


@patch("apps.api.routers.comments.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
@patch("apps.api.routers.comments.require_asset_access")
def test_a_frame_number_the_rate_cannot_hold_is_not_a_timecode(_, __, client, mock_db, auth_headers):
    asset, version = _asset(), _version()
    mock_db.first.side_effect = [asset, version, _media(fps=25.0)]

    with patch("subprocess.run", return_value=_probe("01:00:00:29")):
        r = _get(client, auth_headers, asset, version)

    assert r.json()["start_timecode"] is None


@patch("apps.api.routers.comments.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
@patch("apps.api.routers.comments.require_asset_access")
def test_an_unknown_frame_rate_still_reads_the_timecode(_, __, client, mock_db, auth_headers):
    asset, version = _asset(), _version()
    mock_db.first.side_effect = [asset, version, _media(fps=None)]

    with patch("subprocess.run", return_value=_probe("10:00:00:00")):
        r = _get(client, auth_headers, asset, version)

    assert r.json() == {"start_timecode": "10:00:00:00", "fps": None}


@patch("apps.api.routers.comments.require_asset_access")
def test_a_version_of_another_asset_is_not_found(_, client, mock_db, auth_headers):
    asset = _asset()
    mock_db.first.side_effect = [asset, None]

    with patch("subprocess.run") as run:
        r = _get(client, auth_headers, asset, _version())

    assert r.status_code == 404
    run.assert_not_called()


def test_needs_a_signed_in_user(client):
    r = client.get(f"/assets/{uuid.uuid4()}/versions/{uuid.uuid4()}/source-timecode")
    assert r.status_code in (401, 403)


@patch("apps.api.routers.comments.require_asset_access")
def test_a_stored_timecode_is_answered_without_reading_the_file(_, client, mock_db, auth_headers):
    asset, version = _asset(), _version()
    mock_db.first.side_effect = [asset, version, _media(start_timecode="01:02:30:00")]

    with patch("subprocess.run") as run:
        r = _get(client, auth_headers, asset, version)

    assert r.status_code == 200
    assert r.json() == {"start_timecode": "01:02:30:00", "fps": 25.0}
    run.assert_not_called()


@patch("apps.api.routers.comments.require_asset_access")
def test_a_file_known_to_have_none_is_not_read_again(_, client, mock_db, auth_headers):
    asset, version = _asset(), _version()
    # The empty string is "read, and the file carries no timecode".
    mock_db.first.side_effect = [asset, version, _media(start_timecode="")]

    with patch("subprocess.run") as run:
        r = _get(client, auth_headers, asset, version)

    assert r.status_code == 200
    assert r.json() == {"start_timecode": None, "fps": 25.0}
    run.assert_not_called()


@patch("apps.api.routers.comments.s3_service.generate_internal_presigned_get_url", return_value="http://s3/reel.mov")
@patch("apps.api.routers.comments.require_asset_access")
def test_a_first_read_is_kept_on_the_media_file(_, __, client, mock_db, auth_headers):
    from apps.api.models.asset import MediaFile

    asset, version = _asset(), _version()
    mock_db.first.side_effect = [asset, version, _media()]

    with patch("subprocess.run", return_value=_probe("01:02:30:00")):
        _get(client, auth_headers, asset, version)
    assert mock_db.update.call_args.args[0] == {MediaFile.start_timecode: "01:02:30:00"}

    mock_db.first.side_effect = [asset, version, _media()]
    with patch("subprocess.run", return_value=_probe(None)):
        _get(client, auth_headers, asset, version)
    assert mock_db.update.call_args.args[0] == {MediaFile.start_timecode: ""}
