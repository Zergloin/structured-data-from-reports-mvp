"""Optional early migration smoke test for PGlite. Independent from application runtime."""

import json
import subprocess
from pathlib import Path

if __name__ == "__main__":
    result = subprocess.run(
        ["node", "tests/pg.cjs"],
        input=json.dumps([Path("migrations/base.sql").read_text(), None]) + "\n",
        text=True,
        check=True,
        capture_output=True,
    )
    assert "rows" in json.loads(result.stdout)
