"""ways and water, to find reachable positions

Revision ID: c3d4e5f6a7b8
Revises: b2c3d4e5f6a7
Create Date: 2026-12-27

"""
from typing import Sequence, Union

from alembic import op
import geoalchemy2
import sqlalchemy as sa

revision: str = 'c3d4e5f6a7b8'
down_revision: Union[str, None] = 'b2c3d4e5f6a7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    for table, column, geometry in (
        ('ways', 'road_class', 'MULTILINESTRING'),
        ('water', 'name', 'MULTIPOLYGON'),
    ):
        op.create_table(
            table,
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column(column, sa.String(), nullable=True),
            sa.Column('source_file', sa.String(), nullable=True),
            sa.Column('osm_type', sa.String(), nullable=True),
            sa.Column('osm_id', sa.BigInteger(), nullable=True),
            sa.Column('geom', geoalchemy2.Geometry(geometry, srid=4326, spatial_index=False)),
        )
        op.create_index(f'ix_{table}_source_file', table, ['source_file'])
        op.create_index(f'idx_{table}_geom', table, ['geom'], postgresql_using='gist')


def downgrade() -> None:
    op.drop_table('water')
    op.drop_table('ways')
