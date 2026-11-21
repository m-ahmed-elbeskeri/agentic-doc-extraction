"""Where the project is and what its environment says: the project root, the ``.env``
file, the API token's variable, and which hosts are this machine."""

from __future__ import annotations

import ipaddress
import os
import re
from pathlib import Path

TOKEN_VAR = "AGX_API_TOKEN"  # noqa: S105  (the variable's name, not a token)
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "[::1]")  # this machine, as a Host header names it
DOTENV_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$")


def is_loopback(host: str) -> bool:
    """Whether ``host`` (an address or ``localhost``) is this machine only."""
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:  # a host name: it may resolve to any interface
        return False


def project_root() -> Path:
    """Where the project's folders are (configs/, evals/, data/): ``$AGX_PROJECT_ROOT``, else
    the first of the current folder and the source checkout that has ``evals/suite.yaml``."""
    if env := os.environ.get("AGX_PROJECT_ROOT"):
        return Path(env).resolve()
    for candidate in (Path.cwd(), Path(__file__).resolve().parents[2]):
        if (candidate / "evals" / "suite.yaml").exists():
            return candidate
    return Path.cwd()


def read_dotenv(path: Path) -> dict[str, str]:
    """The ``KEY=value`` lines of a ``.env`` file (``export`` and quotes allowed, ``#`` a
    comment); empty if there is none."""
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.lstrip().startswith("#"):
            continue
        if m := DOTENV_LINE.match(line):
            raw = m.group(2)
            if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "'\"":
                raw = raw[1:-1]
            values[m.group(1)] = raw
    return values


def load_dotenv(path: Path) -> list[str]:
    """Load ``KEY=value`` lines into ``os.environ`` without overriding what is already set
    (the CLI and the server both read the project's ``.env``); the names loaded."""
    loaded = []
    for name, value in read_dotenv(path).items():
        if name not in os.environ:
            os.environ[name] = value
            loaded.append(name)
    return loaded


def default_suite() -> Path:
    """The eval suite when none is named: ``$AGX_SUITE`` (relative to the project root, as
    the server reads it), else the project's ``evals/suite.yaml``."""
    root = project_root()
    path = Path(os.environ.get("AGX_SUITE") or "evals/suite.yaml").expanduser()
    return path if path.is_absolute() else root / path
