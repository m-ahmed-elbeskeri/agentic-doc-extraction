"""The package's layering: each module imports only from its own layer or the ones below.

From the bottom: the settings and utilities; the data model (``core``); reading a document
(``reading``); the forms; the OCR engines and model providers; the agents; the pipeline and its
metrics; the evaluation; the server, the CLI and the package's front door. An import upward,
at the top of a module or inside a function, is a cycle waiting to happen. Imports under
``TYPE_CHECKING`` are for types only and are not counted.
"""

from __future__ import annotations

import ast
from collections.abc import Iterator
from pathlib import Path

SRC = Path(__file__).resolve().parents[2] / "src" / "agentic_extractor"

LAYERS: list[list[str]] = [
    [
        "config",
        "environment",
        "loading",
        "folders",
        "files",
        "plugins",
        "tracing",
        "_version",
        "resources",
    ],
    ["core"],
    ["reading"],
    ["forms"],
    ["ocr_engines", "vlm", "registries"],
    ["agents"],
    ["metrics", "run_report", "pipeline"],
    ["evaluation"],
    ["mistakes", "server", "cli", "__init__", "__main__"],
]


def layer(module: str) -> int:
    """The layer of ``agentic_extractor.<first>...``."""
    parts = module.split(".")
    first = parts[1] if len(parts) > 1 else "__init__"
    for index, names in enumerate(LAYERS):
        if first in names:
            return index
    raise AssertionError(f"{module} is in no layer: add it to LAYERS")


def module_name(path: Path) -> str:
    parts = list(path.relative_to(SRC.parent).with_suffix("").parts)
    if parts[-1] == "__init__" and len(parts) > 1:
        parts = parts[:-1] if len(parts) > 2 else [*parts[:-1], "__init__"]
    return ".".join(parts)


def imported(path: Path) -> Iterator[tuple[str, int]]:
    """The package modules ``path`` imports (with line numbers), not under TYPE_CHECKING."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    types_only = {
        id(sub)
        for node in ast.walk(tree)
        if isinstance(node, ast.If) and "TYPE_CHECKING" in ast.unparse(node.test)
        for sub in ast.walk(node)
    }
    for node in ast.walk(tree):
        if id(node) in types_only:
            continue
        if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            if node.module == "agentic_extractor":  # a submodule, or a name from __init__
                for alias in node.names:
                    found = (SRC / f"{alias.name}.py").exists() or (SRC / alias.name).is_dir()
                    yield f"agentic_extractor.{alias.name if found else '__init__'}", node.lineno
            elif node.module.startswith("agentic_extractor."):
                yield node.module, node.lineno
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.startswith("agentic_extractor."):
                    yield alias.name, node.lineno


def test_no_module_imports_from_a_layer_above_its_own() -> None:
    upward = []
    for path in SRC.rglob("*.py"):
        if "baml_client" in path.parts:  # generated
            continue
        name = module_name(path)
        for target, line in imported(path):
            if layer(target) > layer(name):
                upward.append(f"{path.relative_to(SRC)}:{line} imports {target}")
    assert not upward, "\n".join(sorted(upward))
