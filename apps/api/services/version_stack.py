"""Stacking: one asset becomes the newest versions of another.

Dropping a card on another in the project grid says "this is a later cut of
that", for two files that were uploaded as separate assets. The versions of the
dropped asset (the source) move onto the other (the target) and take the next
numbers there; what was said about them goes with them.

What moves is rows, never objects. A version's files are named in its
`MediaFile` (`s3_key_raw`, `s3_key_processed` and so on), and those keys keep
the source's id in their path for good. Nothing reads a key back out of an
asset's id for a version that is already transcoded, the retention purge
reclaims a version by the keys its row holds, and the orphan sweep derives the
processed prefix from the raw key, so a moved version stays owned.

The source is left with no version at all, soft-deleted versions included:
they move too, still deleted, with numbers of their own. A source that kept
one would pass `was_ever_usable`, sit in the trash, and come back from a
restore as a card with nothing in it. With none it is what a discarded upload
is: gone from the grid and the trash, and collected by the retention purge.
"""
import uuid
from datetime import datetime, timezone

from sqlalchemy import update
from sqlalchemy.orm import Session

from ..models.activity import ActivityLog, Notification
from ..models.approval import Approval
from ..models.asset import Asset, AssetVersion, ProcessingStatus
from ..models.comment import Comment
from ..models.integration import DriveDelivery
from ..models.share import AssetShare, ShareLink, ShareLinkItem
from .versions import next_version_number

#: A version in one of these still has a writer holding its asset's id: the
#: browser pushing parts, or a transcode that names the asset in its output
#: prefix and in the events it publishes.
IN_FLIGHT_STATUSES = (ProcessingStatus.uploading, ProcessingStatus.processing)


def stack_refusal(db: Session, source: Asset, target: Asset) -> tuple[int, str] | None:
    """Why `source` cannot become versions of `target`, as (status, detail)."""
    if source.id == target.id:
        return 400, "An asset cannot be stacked on itself"
    if source.project_id != target.project_id:
        return 400, "Both assets have to be in the same project"
    if source.asset_type != target.asset_type:
        # As `version_type_error` for an upload: an asset keeps the pipeline it
        # was created with, and a version of another kind has no place in it.
        return 400, "Only assets of the same type can be stacked"
    in_flight = db.query(AssetVersion.id).filter(
        AssetVersion.asset_id.in_([source.id, target.id]),
        AssetVersion.processing_status.in_(IN_FLIGHT_STATUSES),
    ).first()
    if in_flight is not None:
        return 409, "One of these assets is still uploading or processing. Try again when it is ready."
    live = db.query(AssetVersion.id).filter(
        AssetVersion.asset_id == source.id, AssetVersion.deleted_at.is_(None),
    ).first()
    if live is None:
        return 409, "The asset has no version to add"
    return None


def _repoint_once(db: Session, model, scope, source_id: uuid.UUID, target_id: uuid.UUID) -> None:
    """Move rows naming the source to the target, one per `scope` at most.

    For rows that grant something on an asset (an item of a share link, a
    direct share): where the target already holds the same grant, the
    source's is dropped rather than doubled.
    """
    for row in db.query(model).filter(model.asset_id == source_id).all():
        twin = db.query(model.id).filter(
            model.asset_id == target_id, *(col == getattr(row, col.key) for col in scope),
        ).first()
        if twin is not None:
            db.delete(row)
        else:
            row.asset_id = target_id


def stack_asset(db: Session, source: Asset, target: Asset) -> list[AssetVersion]:
    """Move every version of `source` onto `target`, and what hangs off them.

    The caller holds both assets' row locks, taken in id order, and has asked
    `stack_refusal`. Does not commit. Returns the moved versions, oldest first.

    - Versions keep their order and take the target's next numbers, so the
      source's newest is the target's newest. Numbers are burned on the target
      as for an upload (`next_version_number`).
    - Neither asset keeps a version set as current: the newest one shows, which
      is the point of dropping a later cut on an earlier one.
    - Comments, approvals and Drive deliveries name both a version and its
      asset, so their asset follows the version. Notifications and the
      activity log follow too, so a bell entry about the source opens the
      asset its comment now lives on.
    - Share links to the source become links to the target, and show the
      stack's latest version as any link does.
    - The source's own fields stay behind with it: metadata, pipeline role
      holders, status, assignee. The target's stand.
    """
    versions = db.query(AssetVersion).filter(
        AssetVersion.asset_id == source.id,
    ).order_by(AssetVersion.version_number).all()
    # Before the versions leave: `current_version_id` may only name a version
    # of its own asset.
    source.current_version_id = None
    target.current_version_id = None
    db.flush()
    for v in versions:
        number = next_version_number(db, target.id)
        db.execute(
            update(AssetVersion).where(AssetVersion.id == v.id)
            .values(asset_id=target.id, version_number=number)
        )
    for model in (Comment, Approval, DriveDelivery, Notification, ActivityLog, ShareLink):
        db.execute(
            update(model).where(model.asset_id == source.id).values(asset_id=target.id)
        )
    _repoint_once(db, ShareLinkItem, (ShareLinkItem.share_link_id,), source.id, target.id)
    _repoint_once(
        db, AssetShare, (AssetShare.shared_with_user_id, AssetShare.shared_with_team_id),
        source.id, target.id,
    )
    source.deleted_at = datetime.now(timezone.utc)
    db.flush()
    for v in versions:
        db.refresh(v)
    return versions
