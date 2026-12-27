"""repeatable imports, unknown heights and datasets

Revision ID: b2c3d4e5f6a7
Revises: a1b2c3d4e5f6
Create Date: 2026-12-27

"""
from typing import Sequence, Union

from alembic import op
import geoalchemy2
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'b2c3d4e5f6a7'
down_revision: Union[str, None] = 'a1b2c3d4e5f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        'ALTER TABLE buildings ALTER COLUMN geom TYPE geometry(MULTIPOLYGON, 4326) '
        'USING ST_Multi(geom)'
    )
    for table in ('buildings', 'forests'):
        op.alter_column(table, 'estimated_height', type_=sa.REAL(), nullable=True, server_default=None)
        # Existing values are import defaults, not measurements.
        op.execute(f'UPDATE {table} SET estimated_height = NULL')
        op.add_column(table, sa.Column('source_file', sa.String(), nullable=True))
        op.add_column(table, sa.Column('osm_type', sa.String(), nullable=True))
        op.add_column(table, sa.Column('osm_id', sa.BigInteger(), nullable=True))
        op.create_index(f'ix_{table}_source_file', table, ['source_file'])
    op.add_column('forests', sa.Column('kind', sa.String(), nullable=True))

    op.create_table(
        'datasets',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('filename', sa.String(), nullable=False, unique=True),
        sa.Column('kind', sa.String(), nullable=False),
        sa.Column('role', sa.String(), nullable=True),
        sa.Column('crs', sa.String(), nullable=True),
        sa.Column('cell_size_m', sa.Float(), nullable=True),
        sa.Column('coverage', geoalchemy2.Geometry('MULTIPOLYGON', srid=4326, spatial_index=False)),
        sa.Column('stats', postgresql.JSONB(), nullable=True),
        sa.Column('imported_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_datasets_coverage', 'datasets', ['coverage'], postgresql_using='gist')


def downgrade() -> None:
    op.drop_table('datasets')
    op.drop_column('forests', 'kind')
    for table, default in (('buildings', '10'), ('forests', '30')):
        op.drop_index(f'ix_{table}_source_file', table_name=table)
        for column in ('source_file', 'osm_type', 'osm_id'):
            op.drop_column(table, column)
        op.execute(f'UPDATE {table} SET estimated_height = {default} WHERE estimated_height IS NULL')
        op.alter_column(
            table, 'estimated_height', type_=sa.Integer(), nullable=False, server_default=default
        )
    # Multi-part buildings cannot be stored as POLYGON; only the first part is kept.
    op.execute(
        'ALTER TABLE buildings ALTER COLUMN geom TYPE geometry(POLYGON, 4326) '
        'USING ST_GeometryN(geom, 1)'
    )
