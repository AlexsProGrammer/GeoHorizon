"""heights of obstacles entered by hand

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2026-12-29

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'e5f6a7b8c9d0'
down_revision: Union[str, None] = 'd4e5f6a7b8c9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'height_overrides',
        sa.Column('osm_type', sa.String(), primary_key=True),
        sa.Column('osm_id', sa.BigInteger(), primary_key=True),
        sa.Column('height', sa.REAL(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table('height_overrides')
