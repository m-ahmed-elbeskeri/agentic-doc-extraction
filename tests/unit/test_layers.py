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
        "errors",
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
    ["server", "cli", "__init__", "__main__"],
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
                # `from agentic_extractor.server import auth` imports the module server.auth.
                folder = SRC.joinpath(*node.module.split(".")[1:])
                # Compared by name, not by exists(): Windows would find suite.py for "Suite".
                subs = {p.stem for p in folder.glob("*.py")} | (
                    {d.name for d in folder.iterdir() if d.is_dir()} if folder.is_dir() else set()
                )
                for alias in node.names:
                    sub = f"{node.module}.{alias.name}"
                    yield (sub if alias.name in subs else node.module), node.lineno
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


# Inside a package, the same rule one level down: its modules in layers, bottom up, a module
# importing only from its own layer or below, and never from the package's own front door
# (its __init__, which imports them all). A package not listed has no inner order to keep.
INNER: dict[str, list[list[str]]] = {
    "server": [
        [
            "env_store",
            "limits",
            "jobs",
            "pages",
            "uploads",
            "guards",
            "models",
            "schemas",
            "tunables",
            "dataset_index",
            "static",
        ],
        ["context", "auth"],
        ["queued", "datasets"],
        ["routes"],
        ["app"],
    ],
    "vlm": [
        ["base", "models", "prices", "baml_client"],  # baml_client: generated, used by baml_adapter
        ["model_io"],
        ["cache", "traced", "handoff", "anthropic_client", "litellm_client", "baml_adapter"],
    ],
    "evaluation": [
        ["suite", "compare"],
        ["repeats", "outputs", "gates", "results"],
        ["suite_edit", "runner", "history"],
        ["report"],
    ],
    "agents": [
        ["base", "regions"],
        ["review", "layout", "ocr", "rules_extractor", "normalizer", "reconciler"],
        ["cross_check", "validator", "vlm_extractor", "synthesizer"],
    ],
    "core": [
        ["confidence", "field_paths", "records", "shapes", "review_ledger"],
        ["schema", "template"],
        ["document", "state"],
    ],
    "reading": [
        ["glyphs", "pdf", "marks", "derived_rules"],
        ["dates", "kinds", "rules_marks"],
        ["normalize"],
    ],
}
# Within a layer the routes are siblings that never import one another (a route's helper that
# another route needs belongs a layer down, in server/queued.py or server/datasets.py).
NO_SIBLINGS = {"server.routes"}


def inner_layer(module: str) -> tuple[str, int] | None:
    """(package, layer) of a module inside a package with an inner order; None for its front
    door or a package without one."""
    parts = module.split(".")[1:]
    if len(parts) < 2 or parts[0] not in INNER:
        return None
    for index, names in enumerate(INNER[parts[0]]):
        if parts[1] in names:
            return parts[0], index
    raise AssertionError(f"{module} is in no layer of {parts[0]}: add it to INNER")


def test_no_module_imports_from_above_its_own_layer_inside_its_package() -> None:
    wrong = []
    for path in SRC.rglob("*.py"):
        if "baml_client" in path.parts:
            continue
        name = module_name(path)
        mine = inner_layer(name)
        if mine is None:
            continue
        package = mine[0]
        for target, line in imported(path):
            where = f"{path.relative_to(SRC)}:{line} imports {target}"
            if target in (f"agentic_extractor.{package}", f"agentic_extractor.{package}.__init__"):
                wrong.append(f"{where} (the package's own front door)")
                continue
            theirs = inner_layer(target)
            if theirs is None or theirs[0] != package:
                continue
            if theirs[1] > mine[1]:
                wrong.append(where)
            group = ".".join(name.split(".")[1:3])
            in_group = name != f"agentic_extractor.{group}"  # the group's own __init__ lists them
            sibling = ".".join(target.split(".")[1:3]) == group and target != name
            if group in NO_SIBLINGS and in_group and sibling:
                wrong.append(f"{where} (a sibling)")
    assert not wrong, "\n".join(sorted(wrong))
