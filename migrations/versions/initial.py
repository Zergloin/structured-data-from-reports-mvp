from pathlib import Path
from alembic import op
import re

revision = "001"
down_revision = None
sql = (Path(__file__).parents[1] / "base.sql").read_text()


def upgrade():
    op.get_bind().exec_driver_sql(sql.replace("%", "%%"))


def downgrade():
    for name in reversed(re.findall(r"create table (\w+)", sql)):
        op.execute(f"DROP TABLE {name} CASCADE")
    op.execute("DROP FUNCTION immutable(),check_seal()")
