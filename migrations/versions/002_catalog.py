"""Optimistic locking for work codes and registry search index."""

from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.execute("alter table work_item add column revision integer not null default 1")
    op.execute("create index registry_page on record(project_id,period desc,id)")


def downgrade():
    op.execute("drop index registry_page")
    op.execute("alter table work_item drop column revision")
