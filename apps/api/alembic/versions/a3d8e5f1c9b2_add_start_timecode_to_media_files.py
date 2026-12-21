"""add start_timecode to media_files

The timecode embedded in an uploaded file: where on its source timeline the
file starts. A reel exported from the middle of a timeline starts at, say,
01:02:30:00, and the player, the EDL export and the DaVinci Resolve panel all
count from it. Reading it means an ffprobe of the raw master over the network,
so it is read once (by the transcode, or by `backfill_media_start_timecode` for
files uploaded earlier) and kept here.

Nullable with no server default and no data backfill in the migration: NULL
means "not read yet", which is exactly true of every existing row. A file that
was read and carries no timecode gets the empty string.

Revision ID: a3d8e5f1c9b2
Revises: c7d2e4f6a8b1
Create Date: 2026-12-21

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a3d8e5f1c9b2'
down_revision: Union[str, Sequence[str], None] = 'c7d2e4f6a8b1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'media_files',
        sa.Column('start_timecode', sa.String(length=16), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('media_files', 'start_timecode')
