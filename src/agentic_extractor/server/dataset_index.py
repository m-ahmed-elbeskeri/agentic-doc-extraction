"""The datasets the server knows: every suite file in the folder of ``$AGX_SUITE``.

A :class:`DatasetIndex` is made for each use (``AppContext.index``), since the folder is read
from the environment each time and the Settings page can change it. Suite files are parsed once
per version (``Suite.cached``), and a PDF's hash once per version of the file, so asking again
is cheap.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml

from agentic_extractor.errors import NotFound
from agentic_extractor.evaluation import Suite
from agentic_extractor.files import FileVersion, file_version
from agentic_extractor.forms import FormContract

log = logging.getLogger(__name__)


class DatasetIndex:
    def __init__(self, default: Path, form: Callable[[Suite], FormContract]) -> None:
        self.default = default  # $AGX_SUITE: the default dataset, listed first
        self._form = form  # a dataset's form

    def datasets(self) -> dict[str, tuple[Path, Suite]]:
        """Every suite file (*.yaml) in the default's folder, by file name, the default first.
        Files that are not suites are skipped."""
        default = self.default
        found: dict[str, tuple[Path, Suite]] = {}
        files = sorted({default, *default.parent.glob("*.yaml"), *default.parent.glob("*.yml")})
        for path in sorted(files, key=lambda f: (f != default, f.name)):
            try:
                found[path.name] = (path, Suite.cached(path))
            except (OSError, ValueError, TypeError, yaml.YAMLError):
                continue
        return found

    def suite_file(self, name: str | None) -> Path:
        """A dataset by file name (None: the default); 404 if there is no such dataset."""
        if not name:
            return self.default
        known = self.datasets()
        if name not in known:
            raise NotFound(f"unknown dataset {name!r}")
        return known[name][0]

    def load_suite(self, name: str | None = None) -> Suite:
        return Suite.load(self.suite_file(name))

    def case_pdfs(self) -> dict[str, Path]:
        """Every PDF a dataset's case reads, by file name (the first dataset to name it wins)."""
        found: dict[str, Path] = {}
        for _, suite in self.datasets().values():
            for case in suite.cases:
                pdf = case.input.resolve()
                if pdf.suffix.lower() == ".pdf" and pdf.is_file():
                    found.setdefault(pdf.name, pdf)
        return found

    def case_pdf(self, dataset_file: str, case_id: str) -> Path | None:
        """The PDF of case ``case_id`` in dataset ``dataset_file``, if both still exist."""
        known = self.datasets().get(dataset_file)
        case = next((c for c in known[1].cases if c.id == case_id), None) if known else None
        return case.input.resolve() if case is not None and case.input.is_file() else None

    def golden_for(self, pdf: Path) -> dict[str, Any] | None:
        """Ground truth for a PDF, matched by content, from the first dataset that has it. A
        golden file that cannot be read is no ground truth (logged): the run is not scored,
        and is not lost."""
        digest = _sha256(pdf)
        for path, suite in self.datasets().values():
            for case in suite.cases:
                try:
                    if not (case.input.exists() and _sha256(case.input) == digest):
                        continue
                    golden = json.loads(case.golden.read_text(encoding="utf-8"))
                except (OSError, ValueError) as exc:
                    log.warning("case %s of %s not used to score: %s", case.id, path.name, exc)
                    continue
                if not isinstance(golden, dict):
                    log.warning(
                        "case %s of %s not used to score: its golden file is not an object",
                        case.id,
                        path.name,
                    )
                    continue
                return {
                    "case_id": case.id,
                    "document": golden,
                    "critical_fields": suite.critical_for(self._form(suite)),
                    "dataset": path.name,
                }
        return None


def _sha256(path: Path) -> str:
    return _sha256_of(file_version(path))


@lru_cache(maxsize=256)
def _sha256_of(version: FileVersion) -> str:
    """A file's hash, computed once per version of the file."""
    return hashlib.sha256(Path(version[0]).read_bytes()).hexdigest()
