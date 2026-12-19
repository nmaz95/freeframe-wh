"""Stacking one asset on another: `POST /assets/{id}/stack`.

Two files uploaded as separate assets turn out to be two cuts of one thing;
dropping one card on the other makes the dropped asset the newest versions of
the other. Rows move, objects do not, and the dropped asset must not be left
somewhere it can come back from empty (see `services/version_stack.py`).

Against a real Postgres: the numbering is an `UPDATE ... RETURNING`, the
versions move under a unique constraint, and what matters is what the rows
say afterwards.
"""
import uuid

import pytest

from apps.api.models.activity import Notification, NotificationType
from apps.api.models.approval import Approval, ApprovalStatus
from apps.api.models.asset import Asset, AssetType, AssetVersion, MediaFile, ProcessingStatus
from apps.api.models.comment import Comment
from apps.api.models.project import ProjectRole
from apps.api.models.share import ShareLink, ShareLinkItem
from apps.api.services.restore_rules import was_ever_usable


@pytest.fixture
def owner(seed):
    return seed.user(name="Olga Owner")


@pytest.fixture
def project(seed, owner):
    return seed.project(owner)


def _stack(as_user, user, target, source):
    return as_user(user).post(f"/assets/{target.id}/stack", json={"source_asset_id": str(source.id)})


def _numbers(seed, asset):
    return [(v.version_number, v.deleted_at is not None) for v in seed.versions_of(asset)]


def test_the_dropped_assets_versions_become_the_newest_in_their_order(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner, name="spot", versions=2)
    source = seed.media(project, owner, name="spot-new", versions=2)
    first, second = seed.versions_of(source)

    r = _stack(as_user, owner, target, source)

    assert r.status_code == 200, r.text
    live_db.expire_all()
    assert [v.version_number for v in seed.versions_of(target)] == [1, 2, 3, 4]
    assert live_db.get(AssetVersion, first.id).version_number == 3
    assert live_db.get(AssetVersion, second.id).version_number == 4
    assert live_db.get(Asset, target.id).last_version_number == 4
    assert r.json()["id"] == str(target.id)
    assert r.json()["latest_version"]["id"] == str(second.id)
    assert r.json()["name"] == "spot"


def test_the_files_keep_their_keys(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later")
    (moved,) = seed.versions_of(source)
    before = live_db.query(MediaFile).filter(MediaFile.version_id == moved.id).one()
    keys = (before.s3_key_raw, before.s3_key_processed, before.s3_key_thumbnail)

    assert _stack(as_user, owner, target, source).status_code == 200

    live_db.expire_all()
    after = live_db.query(MediaFile).filter(MediaFile.version_id == moved.id).one()
    assert (after.s3_key_raw, after.s3_key_processed, after.s3_key_thumbnail) == keys


def test_the_dropped_asset_is_gone_and_cannot_be_restored_empty(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later", versions=2)
    # A version already in the trash goes too, still deleted: one left behind
    # would make the source restorable with nothing live in it.
    trashed = seed.versions_of(source)[0]
    seed.trash(trashed)

    assert _stack(as_user, owner, target, source).status_code == 200

    live_db.expire_all()
    assert live_db.get(Asset, source.id).deleted_at is not None
    assert seed.versions_of(source) == []
    assert _numbers(seed, target) == [(1, False), (2, True), (3, False)]
    assert live_db.query(Asset.id).filter(Asset.id == source.id, was_ever_usable()).first() is None
    assert as_user(owner).post(f"/assets/{source.id}/restore").status_code == 404
    trash = as_user(owner).get(f"/projects/{project.id}/trash").json()
    assert str(source.id) not in [a["id"] for a in trash["assets"]]


def test_what_was_said_about_a_version_follows_it(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later")
    (moved,) = seed.versions_of(source)
    comment = Comment(asset_id=source.id, version_id=moved.id, author_id=owner.id, body="trim the end")
    approval = Approval(asset_id=source.id, version_id=moved.id, user_id=owner.id,
                        status=ApprovalStatus.approved)
    live_db.add_all([comment, approval])
    live_db.flush()
    bell = Notification(user_id=owner.id, type=NotificationType.comment, asset_id=source.id,
                        comment_id=comment.id)
    live_db.add(bell)
    live_db.flush()

    assert _stack(as_user, owner, target, source).status_code == 200

    live_db.expire_all()
    assert live_db.get(Comment, comment.id).asset_id == target.id
    assert live_db.get(Comment, comment.id).version_id == moved.id
    assert live_db.get(Approval, approval.id).asset_id == target.id
    assert live_db.get(Notification, bell.id).asset_id == target.id
    listed = as_user(owner).get(f"/assets/{target.id}/comments").json()
    assert [c["body"] for c in listed] == ["trim the end"]


def test_a_version_set_as_current_gives_way_to_the_dropped_one(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner, versions=2)
    pinned = seed.versions_of(target)[0]
    target.current_version_id = pinned.id
    source = seed.media(project, owner, name="later")
    (moved,) = seed.versions_of(source)
    source.current_version_id = moved.id
    live_db.flush()

    r = _stack(as_user, owner, target, source)

    assert r.status_code == 200, r.text
    live_db.expire_all()
    assert live_db.get(Asset, target.id).current_version_id is None
    assert live_db.get(Asset, source.id).current_version_id is None
    assert r.json()["latest_version"]["id"] == str(moved.id)


def test_share_links_to_the_dropped_asset_lead_to_the_stack(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later")
    direct = ShareLink(token=f"tok-{uuid.uuid4()}", created_by=owner.id, asset_id=source.id)
    both = ShareLink(token=f"tok-{uuid.uuid4()}", created_by=owner.id, project_id=project.id)
    only_source = ShareLink(token=f"tok-{uuid.uuid4()}", created_by=owner.id, project_id=project.id)
    live_db.add_all([direct, both, only_source])
    live_db.flush()
    live_db.add_all([
        ShareLinkItem(share_link_id=both.id, asset_id=target.id),
        ShareLinkItem(share_link_id=both.id, asset_id=source.id),
        ShareLinkItem(share_link_id=only_source.id, asset_id=source.id),
    ])
    live_db.flush()

    assert _stack(as_user, owner, target, source).status_code == 200

    live_db.expire_all()
    assert live_db.get(ShareLink, direct.id).asset_id == target.id

    def items(link):
        return [i.asset_id for i in live_db.query(ShareLinkItem).filter(ShareLinkItem.share_link_id == link.id)]

    # Not listed twice where the link already held the target.
    assert items(both) == [target.id]
    assert items(only_source) == [target.id]


def _unchanged(seed, target, source):
    return _numbers(seed, target) == [(1, False)] and _numbers(seed, source) == [(1, False)]


def test_refused_on_itself(seed, as_user, owner, project):
    asset = seed.media(project, owner)

    r = _stack(as_user, owner, asset, asset)

    assert r.status_code == 400
    assert _numbers(seed, asset) == [(1, False)]


def test_refused_across_types(seed, as_user, live_db, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="still")
    source.asset_type = AssetType.image
    live_db.flush()

    r = _stack(as_user, owner, target, source)

    assert r.status_code == 400
    assert r.json()["detail"] == "Only assets of the same type can be stacked"
    assert _unchanged(seed, target, source)


def test_refused_across_projects(seed, as_user, owner, project):
    target = seed.media(project, owner)
    source = seed.media(seed.project(owner, name="other"), owner, name="elsewhere")

    r = _stack(as_user, owner, target, source)

    assert r.status_code == 400
    assert _unchanged(seed, target, source)


@pytest.mark.parametrize("status", [ProcessingStatus.uploading, ProcessingStatus.processing])
@pytest.mark.parametrize("which", ["source", "target"])
def test_refused_while_either_is_still_on_its_way(seed, as_user, live_db, owner, project, status, which):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later")
    busy = seed.versions_of(source if which == "source" else target)[0]
    busy.processing_status = status
    live_db.flush()

    r = _stack(as_user, owner, target, source)

    assert r.status_code == 409
    assert _unchanged(seed, target, source)


def test_refused_to_someone_who_cannot_edit_the_project(seed, as_user, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later")
    reviewer = seed.user(name="Rita Reviewer")
    seed.member(project, reviewer, role=ProjectRole.reviewer)

    r = _stack(as_user, reviewer, target, source)

    assert r.status_code == 403
    assert _unchanged(seed, target, source)


def test_a_deleted_asset_is_not_found(seed, as_user, owner, project):
    target = seed.media(project, owner)
    source = seed.media(project, owner, name="later")
    seed.trash(source)

    assert _stack(as_user, owner, target, source).status_code == 404
    assert _stack(as_user, owner, source, target).status_code == 404
