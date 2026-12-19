"""merge upstream's share preview thumbnails with the fork's head

Revision ID: c7d2e4f6a8b1
Revises: a3c9e7f1b2d8, b6f1d8a3c5e7
Create Date: 2026-12-19 10:00:00.000000

"""
from typing import Sequence, Union


# revision identifiers, used by Alembic.
revision: str = 'c7d2e4f6a8b1'
down_revision: Union[str, Sequence[str], None] = ('a3c9e7f1b2d8', 'b6f1d8a3c5e7')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
