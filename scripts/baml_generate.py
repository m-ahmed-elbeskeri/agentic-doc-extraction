"""Regenerate the typed BAML client from baml_src/, with the same bytes on every system.

``baml-cli generate`` writes mixed line endings on Windows (some CRLF, a lone CR at the end of
some files), and git then stores those files as binary, so the generated client differed from
the one CI generates on Linux. This runs the generator and then rewrites every generated file
with LF line endings only, so ``make baml`` and CI's staleness check agree.

    uv run python scripts/baml_generate.py
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

CLIENT = Path(__file__).resolve().parents[1] / "src" / "agentic_extractor" / "vlm" / "baml_client"


def lf_only(data: bytes) -> bytes:
    """``data`` with CRLF and lone CR line endings as LF, ending in exactly one newline."""
    text = data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
    return text.rstrip(b"\n") + b"\n"


def main() -> int:
    cli = shutil.which("baml-cli")
    if cli is None:
        print("baml-cli not found: install the baml extra (uv sync --all-extras)", file=sys.stderr)
        return 1
    subprocess.run([cli, "generate"], check=True)  # noqa: S603 - fixed arguments, no shell
    for path in sorted(CLIENT.rglob("*.py")):
        data = path.read_bytes()
        if (fixed := lf_only(data)) != data:
            path.write_bytes(fixed)
    return 0


if __name__ == "__main__":
    sys.exit(main())
