"""dataset versions and names of places

Revision ID: d4e5f6a7b8c9
Revises: c3d4e5f6a7b8
Create Date: 2026-12-29

"""
from typing import Sequence, Union

from alembic import op
import geoalchemy2
import sqlalchemy as sa

revision: str = 'd4e5f6a7b8c9'
down_revision: Union[str, None] = 'c3d4e5f6a7b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('datasets', sa.Column('version', sa.String(), nullable=True))
    op.execute('UPDATE datasets SET version = md5(random()::text || id::text)')
    op.alter_column('datasets', 'version', nullable=False)

    op.create_table(
        'places',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('name', sa.String(), nullable=False),
        sa.Column('kind', sa.String(), nullable=False),
        sa.Column('ele', sa.REAL(), nullable=True),
        sa.Column('source_file', sa.String(), nullable=True),
        sa.Column('osm_type', sa.String(), nullable=True),
        sa.Column('osm_id', sa.BigInteger(), nullable=True),
        sa.Column('geom', geoalchemy2.Geometry('POINT', srid=4326, spatial_index=False)),
    )
    op.create_index('ix_places_source_file', 'places', ['source_file'])
    op.create_index('idx_places_geom', 'places', ['geom'], postgresql_using='gist')


def downgrade() -> None:
    op.drop_table('places')
    op.drop_column('datasets', 'version')
