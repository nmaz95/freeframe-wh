"""merge upstream v1.24.0 (share link defaults) with the fork's push subscriptions

Revision ID: a3c9e7f1b2d8
Revises: 5d3304e7ce8d, e5f6a7b8c9d0
Create Date: 2026-12-13 16:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a3c9e7f1b2d8'
down_revision: Union[str, Sequence[str], None] = ('5d3304e7ce8d', 'e5f6a7b8c9d0')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
