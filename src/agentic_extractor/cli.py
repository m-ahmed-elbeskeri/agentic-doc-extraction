"""Command-line interface: ``agx extract | eval | validate | serve | config``."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import yaml

from agentic_extractor import __version__
from agentic_extractor.config import Settings, load_settings


def _configure_logging(settings: Settings, verbose: int) -> None:
    level = "DEBUG" if verbose > 1 else ("INFO" if verbose == 1 else settings.logging.level)
    if settings.logging.json_format:
        fmt = '{"ts":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}'
    else:
        fmt = "%(asctime)s %(levelname)-7s %(name)s: %(message)s"
    logging.basicConfig(level=level, format=fmt, stream=sys.stderr, force=True)
    for noisy in ("httpx", "httpx2", "anthropic", "LiteLLM", "litellm", "PIL"):
        logging.getLogger(noisy).setLevel(max(logging.WARNING, logging.getLevelName(level)))


def _settings(args: argparse.Namespace) -> Settings:
    overrides = list(args.set or [])
    if getattr(args, "strategy", None):
        overrides.append(f"pipeline.strategy={args.strategy}")
    return load_settings(args.config, overrides)


def _common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("-c", "--config", help="YAML config file (see configs/)")
    parser.add_argument(
        "--set",
        action="append",
        metavar="KEY=VALUE",
        help="override a config value, e.g. --set vlm.model=claude-sonnet-5-5 (repeatable)",
    )
    parser.add_argument("-v", "--verbose", action="count", default=0)


def _write_json(path: str | None, data: Any, indent: int) -> None:
    text = json.dumps(data, indent=indent, ensure_ascii=False, default=str)
    if path in (None, "-"):
        sys.stdout.write(text + "\n")
    else:
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(text + "\n", encoding="utf-8")


# --------------------------------------------------------------------------- commands


def cmd_extract(args: argparse.Namespace) -> int:
    from agentic_extractor.pipeline import ExtractionPipeline

    settings = _settings(args)
    _configure_logging(settings, args.verbose)
    result = ExtractionPipeline(settings).run(args.input)
    _write_json(args.output, result.document, settings.output.indent)
    report = result.report()
    if args.report:
        _write_json(args.report, report, settings.output.indent)
    summary = report["summary"]
    print(
        f"[{report['strategy']}] {summary['fields_extracted']} fields, "
        f"{summary['issues']['error']} errors, {summary['issues']['warning']} warnings "
        f"in {summary['elapsed_s']}s",
        file=sys.stderr,
    )
    for issue in report["issues"]:
        if issue["severity"] in ("error", "warning"):
            print(
                f"  {issue['severity']:7s} {issue['code']}: {issue['path']} - {issue['message']}",
                file=sys.stderr,
            )
    return 2 if args.fail_on_error and summary["issues"]["error"] else 0


def cmd_eval(args: argparse.Namespace) -> int:
    from agentic_extractor.evaluation import (
        Suite,
        load_baseline,
        run_suite,
        to_markdown,
        write_reports,
    )

    settings = _settings(args)
    _configure_logging(settings, args.verbose)
    suite = Suite.load(args.suite)
    out_dir = Path(args.out_dir)
    result = run_suite(
        suite,
        settings,
        case_ids=args.case or None,
        baseline=load_baseline(args.baseline) if args.baseline else None,
        outputs_dir=out_dir / "outputs",
    )
    json_path, md_path = write_reports(result, out_dir)
    print(to_markdown(result, show_correct=args.show_correct))
    print(f"reports: {md_path} , {json_path}", file=sys.stderr)
    if args.update_baseline:
        Path(args.update_baseline).parent.mkdir(parents=True, exist_ok=True)
        Path(args.update_baseline).write_text(
            json_path.read_text(encoding="utf-8"), encoding="utf-8"
        )
        print(f"baseline updated: {args.update_baseline}", file=sys.stderr)
    return 0 if result.passed else 1


def cmd_validate(args: argparse.Namespace) -> int:
    from agentic_extractor.schema import validate_document

    doc = json.loads(Path(args.json_file).read_text(encoding="utf-8"))
    issues = validate_document(doc)
    for issue in issues:
        print(f"{issue.path or '$'}: {issue.message}")
    print("valid" if not issues else f"{len(issues)} schema error(s)", file=sys.stderr)
    return 1 if issues else 0


def cmd_config(args: argparse.Namespace) -> int:
    settings = _settings(args)
    sys.stdout.write(yaml.safe_dump(settings.model_dump(mode="json"), sort_keys=False))
    return 0


def cmd_handoff(args: argparse.Namespace) -> int:
    from agentic_extractor.vlm.handoff import pending

    root = args.dir or _settings(args).vlm.handoff_dir
    waiting = pending(root)
    for item in waiting:
        print(
            f"{item['folder']}  {item['model']}  {item['schema_name']}  {item['images']} image(s)"
        )
    print(f"{len(waiting)} request(s) waiting for an answer in {root}", file=sys.stderr)
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    try:
        import uvicorn

        from agentic_extractor.server import create_app
    except ImportError:
        print("the web app needs `pip install agentic-extractor[server]`", file=sys.stderr)
        return 1
    logging.basicConfig(level="INFO", format="%(asctime)s %(levelname)-7s %(name)s: %(message)s")
    print(
        f"Agentic Extractor on http://{args.host}:{args.port}  (API docs: /api/docs)",
        file=sys.stderr,
    )
    uvicorn.run(create_app(), host=args.host, port=args.port, log_level="info")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="agx", description="Agentic document extraction: scanned PDF form -> schema JSON."
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    strategies = ["auto", "rules", "vlm", "hybrid"]
    p = sub.add_parser("extract", help="extract one PDF to JSON")
    p.add_argument("input", type=Path)
    p.add_argument("-o", "--output", help="output JSON path (default: stdout)")
    p.add_argument("-r", "--report", help="write the run report (provenance, issues, trace)")
    p.add_argument("-s", "--strategy", choices=strategies)
    p.add_argument("--fail-on-error", action="store_true", help="exit 2 if any error issue")
    _common(p)
    p.set_defaults(func=cmd_extract)

    p = sub.add_parser("eval", help="run the golden-set evaluation suite")
    p.add_argument("--suite", default="evals/suite.yaml")
    p.add_argument("-s", "--strategy", choices=strategies)
    p.add_argument("--case", action="append", help="only run this case id (repeatable)")
    p.add_argument("--out-dir", default="evals/reports/latest")
    p.add_argument("--baseline", help="fail on fields that regressed vs this results JSON")
    p.add_argument("--update-baseline", metavar="PATH", help="save this run as the baseline")
    p.add_argument("--show-correct", action="store_true", help="list correct fields too")
    _common(p)
    p.set_defaults(func=cmd_eval)

    p = sub.add_parser("validate", help="validate a JSON file against the output schema")
    p.add_argument("json_file", type=Path)
    p.set_defaults(func=cmd_validate)

    p = sub.add_parser("serve", help="web app + REST API (needs the [server] extra)")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--host", default="127.0.0.1")
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("handoff", help="list model requests waiting for a hand-off answer")
    p.add_argument("--dir", help="hand-off folder (default: vlm.handoff_dir)")
    _common(p)
    p.set_defaults(func=cmd_handoff)

    p = sub.add_parser("config", help="print the effective configuration")
    p.add_argument("-s", "--strategy", choices=strategies)
    _common(p)
    p.set_defaults(func=cmd_config)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):  # Windows consoles default to cp1252
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    args = build_parser().parse_args(argv)
    code: int = args.func(args)
    return code


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
