"""The package version, read from the installed package's metadata: pyproject.toml's
``version`` is the one place it is written (the tracer and the API read it from here)."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("agentic-extractor")
except PackageNotFoundError:  # run from a source tree that was never installed
    __version__ = "0+unknown"
