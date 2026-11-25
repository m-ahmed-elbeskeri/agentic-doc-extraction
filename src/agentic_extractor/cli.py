"""Command-line interface: ``agx extract | eval | validate | serve | handoff | config``.

Exit codes: 0 success; 1 a check failed (an eval gate, a waiting hand-off request with
``handoff --check``); 2 a usage or settings mistake (a file that is not a PDF included); 3 the
pages do not look like the form (``TEMPLATE_MISMATCH``: never a valid extraction), or
``extract --fail-on-error`` found an error-level issue in the document.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import yaml

from agentic_extractor import __version__
from agentic_extractor.config import MAX_EVAL_REPEATS, STRATEGIES, Settings
from agentic_extractor.environment import (
    TOKEN_VAR,
    default_suite,
    is_loopback,
    load_dotenv,
    project_root,
)
from agentic_extractor.errors import USER_MISTAKES, MissingFile, one_line
from agentic_extractor.files import write_text_atomic
from agentic_extractor.folders import resolve_paths
from agentic_extractor.loading import ENV_CONFIG_FILE, load_settings
from agentic_extractor.registries import check_settings

EXIT_OK, EXIT_FAILED, EXIT_USAGE, EXIT_DOCUMENT_ERRORS = 0, 1, 2, 3


class JsonLogFormatter(logging.Formatter):
    """One JSON object per line (``logging.json_format``), for a log collector."""

    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": self.formatTime(record),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        if record.exc_info:
            entry["exc"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def _repeats(text: str) -> int:
    """``--repeat``: a whole number from 1 to MAX_EVAL_REPEATS (argparse says why if not)."""
    try:
        n = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a whole number: {text!r}") from None
    if not 1 <= n <= MAX_EVAL_REPEATS:
        raise argparse.ArgumentTypeError(f"must be 1 to {MAX_EVAL_REPEATS}, not {n}")
    return n


def _configure_logging(settings: Settings, verbose: int, *, quiet: bool = True) -> str:
    """``-v`` INFO, ``-vv`` DEBUG; else the profile's ``logging.level``, but with ``quiet`` at
    least WARNING, so the agents' INFO lines do not bury a command's output (the scorecard, a
    run's summary); a server, which has no other output, logs at the profile's level. The
    level set."""
    level = "DEBUG" if verbose > 1 else ("INFO" if verbose == 1 else settings.logging.level)
    if quiet and not verbose and logging.getLevelName(level) < logging.WARNING:
        level = "WARNING"
    handler = logging.StreamHandler(sys.stderr)
    if settings.logging.json_format:
        handler.setFormatter(JsonLogFormatter())
    else:
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s"))
    logging.basicConfig(level=level, handlers=[handler], force=True)
    for noisy in ("httpx", "httpx2", "anthropic", "LiteLLM", "litellm", "PIL"):
        logging.getLogger(noisy).setLevel(max(logging.WARNING, logging.getLevelName(level)))
    return level


def _settings(args: argparse.Namespace) -> Settings:
    overrides = list(getattr(args, "set", None) or [])
    if getattr(args, "strategy", None):
        overrides.append(f"pipeline.strategy={args.strategy}")
    if not args.config and (named := os.environ.get(ENV_CONFIG_FILE)):
        # A profile saved as the default on the web app's Settings page applies here too.
        print(f"profile: {named} (from {ENV_CONFIG_FILE})", file=sys.stderr)
    # Relative folders are the project's, wherever agx is run from (as the server reads them).
    return resolve_paths(check_settings(load_settings(args.config, overrides)), project_root())


def _common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("-c", "--config", help="YAML config file (see configs/)")
    parser.add_argument(
        "--set",
        action="append",
        metavar="KEY=VALUE",
        help="override a config value, e.g. --set vlm.model=claude-sonnet-5-5 (repeatable)",
    )
    parser.add_argument("-v", "--verbose", action="count", default=0)


def _check_destination(path: str | None) -> None:
    """:class:`MissingFile` if ``path`` (a file to write) is in a folder that is not there."""
    if path not in (None, "-", os.devnull) and not Path(str(path)).parent.is_dir():
        raise MissingFile(f"folder not found: {Path(str(path)).parent}")


def _write_json(path: str | None, data: Any, indent: int) -> None:
    text = json.dumps(data, indent=indent, ensure_ascii=False, default=str)
    if path in (None, "-"):
        sys.stdout.write(text + "\n")
    else:
        _check_destination(path)
        write_text_atomic(Path(str(path)), text + "\n")


# --------------------------------------------------------------------------- commands


def paid_run_notice(settings: Settings) -> str | None:
    """The line to print when ``strategy: auto`` will call a model (credentials were found, the
    project's .env included), so a run that costs money never looks like an offline one."""
    from agentic_extractor.vlm import credentials_available

    if settings.pipeline.strategy != "auto" or not all(
        map(credentials_available, settings.model_configs())
    ):
        return None
    vlm = settings.vlm
    second = f", then {vlm.escalate_model}" if vlm.escalate_model else ""
    return (
        f"notice: strategy auto found credentials, so this is a paid run: crops of the flagged "
        f"fields go to {vlm.provider} ({vlm.model}{second}); --strategy rules keeps it offline"
    )


def _print_notice(settings: Settings) -> None:
    if (notice := paid_run_notice(settings)) is not None:
        print(notice, file=sys.stderr)


def cmd_extract(args: argparse.Namespace) -> int:
    from agentic_extractor.pipeline import ExtractionPipeline

    settings = _settings(args)
    _configure_logging(settings, args.verbose)
    _print_notice(settings)
    for destination in (args.output, args.report):  # both, before anything runs or is written
        _check_destination(destination)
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
    if any(i["code"] == "TEMPLATE_MISMATCH" for i in report["issues"]):
        # An output with nothing in it, not a result: fail whatever --fail-on-error says.
        print("error: the pages do not look like this form (TEMPLATE_MISMATCH)", file=sys.stderr)
        return EXIT_DOCUMENT_ERRORS
    return EXIT_DOCUMENT_ERRORS if args.fail_on_error and summary["issues"]["error"] else EXIT_OK


def cmd_eval(args: argparse.Namespace) -> int:
    from agentic_extractor.evaluation import (
        Suite,
        UnknownCases,
        load_baseline,
        run_suite,
        to_markdown,
        write_reports,
    )
    from agentic_extractor.pipeline import require_credentials

    settings = _settings(args)
    _configure_logging(settings, args.verbose)
    require_credentials(settings)  # not case after case: exit 2 now
    _print_notice(settings)
    if args.update_baseline and args.case and not args.force:
        # A baseline from some cases would stop CI comparing the others.
        print(
            "error: --update-baseline needs every case; drop --case (or add --force)",
            file=sys.stderr,
        )
        return EXIT_USAGE
    suite = Suite.load(args.suite or default_suite(), check_files=True)
    out_dir = args.out_dir or project_root() / "evals" / "reports" / "latest"
    try:
        result = run_suite(
            suite,
            settings,
            case_ids=args.case or None,
            repeats=args.repeat,
            baseline=load_baseline(args.baseline) if args.baseline else None,
            outputs_dir=out_dir / "outputs",
        )
    except UnknownCases as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    json_path, md_path = write_reports(result, out_dir)
    print(to_markdown(result, show_correct=args.show_correct))
    print(f"reports: {md_path} , {json_path}", file=sys.stderr)
    if settings.vlm.provider == "handoff" and not result.passed:
        from agentic_extractor.vlm.handoff import pending

        # A hand-off run that misses its gate because requests wait says why.
        if waiting := pending(settings.vlm.handoff_dir):
            print(_waiting_message(waiting, settings.vlm.handoff_answers), file=sys.stderr)
    if args.update_baseline:
        if not result.passed and not args.force:
            # A failing run (a gate missed, or a case that crashed and scored as all missing)
            # would become the bar every later run is compared against.
            print("baseline NOT updated: this run failed its gates (add --force)", file=sys.stderr)
            return EXIT_FAILED
        write_text_atomic(Path(args.update_baseline), json_path.read_text(encoding="utf-8"))
        print(f"baseline updated: {args.update_baseline}", file=sys.stderr)
    return EXIT_OK if result.passed else EXIT_FAILED


def cmd_validate(args: argparse.Namespace) -> int:
    """Both layers of the configured form's contract: its JSON Schema and its typed model."""
    from agentic_extractor.core.schema import validation_report
    from agentic_extractor.forms import form_contract, load_template

    settings = _settings(args)
    form = form_contract(load_template(settings.pipeline.template).id)
    if not Path(args.json_file).is_file():
        raise MissingFile(f"file not found: {args.json_file}")
    try:
        doc = json.loads(Path(args.json_file).read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        print(f"error: {args.json_file} is not a JSON document ({exc})", file=sys.stderr)
        return EXIT_USAGE
    report = validation_report(doc, form)
    for error in report["errors"]:
        print(f"{error['path']}: {error['message']} ({error['source']})")
    errors = len(report["errors"])
    print("valid" if not errors else f"{errors} error(s)", file=sys.stderr)
    return EXIT_OK if report["valid"] else EXIT_FAILED


def cmd_config(args: argparse.Namespace) -> int:
    settings = _settings(args)
    sys.stdout.write(yaml.safe_dump(settings.model_dump(mode="json"), sort_keys=False))
    return 0


STALE_HANDOFF = (
    "error: the recorded stand-in answers no longer match the questions (a prompt, threshold "
    "or normaliser changed): answer the waiting requests (agx handoff) or revert"
)


def _waiting_message(waiting: list[dict[str, Any]], kept: list[str]) -> str:
    """Why requests wait: stale kept answers (the same model and schema were answered before:
    a question changed), or requests no one has answered yet."""
    from agentic_extractor.vlm.handoff import stale

    if stale(waiting, kept):
        return STALE_HANDOFF
    return (
        f"error: {len(waiting)} request(s) await answers: answer them (agx handoff lists them), "
        "then run again"
    )


def cmd_handoff(args: argparse.Namespace) -> int:
    from agentic_extractor.vlm.handoff import forget_used, keep_answered, pending, unused_answers

    vlm = _settings(args).vlm
    root = args.dir or vlm.handoff_dir
    if args.forget_used:
        forget_used(root)
        print("record of kept answers read cleared: run the hand-off evals, then --unused",
              file=sys.stderr)  # fmt: skip
        return EXIT_OK
    if args.unused:
        unused = unused_answers(root, vlm.handoff_answers)
        for folder in unused:
            print(folder)
        print(
            f"{len(unused)} kept answer(s) no run read since the record was cleared",
            file=sys.stderr,
        )
        return EXIT_FAILED if args.check and unused else EXIT_OK
    if args.keep:
        if not vlm.handoff_answers:
            print(
                "error: --keep needs vlm.handoff_answers (a kept-answers folder)", file=sys.stderr
            )
            return EXIT_USAGE
        moved = keep_answered(root, vlm.handoff_answers[0])
        print(f"kept {len(moved)} answer(s) in {vlm.handoff_answers[0]}", file=sys.stderr)
    waiting = pending(root)
    for item in waiting:
        print(
            f"{item['folder']}  {item['model']}  {item['schema_name']}  {item['images']} image(s)"
        )
    print(f"{len(waiting)} request(s) waiting for an answer in {root}", file=sys.stderr)
    if args.check and waiting:
        print(_waiting_message(waiting, vlm.handoff_answers), file=sys.stderr)
        return EXIT_FAILED
    return EXIT_OK


# Set by the container's own setup (docker-compose.yml, `make docker-run`), whose published port
# is the host's loopback: the server must bind 0.0.0.0 inside, and needs no token.
INSECURE_VAR = "AGX_INSECURE"


def cmd_serve(args: argparse.Namespace) -> int:
    try:
        import uvicorn

        from agentic_extractor.server import create_app
    except ImportError:
        print("error: the web app needs `pip install agentic-extractor[server]`", file=sys.stderr)
        return EXIT_USAGE  # a setup mistake, as a missing file is
    insecure = args.insecure or os.environ.get(INSECURE_VAR) == "1"
    if not (is_loopback(args.host) or os.environ.get(TOKEN_VAR) or insecure):
        print(
            f"error: --host {args.host} makes the API reachable from other machines, and it has "
            f"no authentication: set {TOKEN_VAR} (see docs/DEPLOYMENT.md), or pass --insecure "
            f"(or set {INSECURE_VAR}=1) if the port is reachable from this machine only",
            file=sys.stderr,
        )
        return EXIT_USAGE
    if args.config:
        if not args.config.is_file():
            raise MissingFile(f"file not found: {args.config}")
        os.environ[ENV_CONFIG_FILE] = str(args.config.resolve())  # read on every request
    # The profile's logging section (level, JSON lines), as every other command honours it;
    # uvicorn's own loggers go through the same handler (log_config=None leaves them to it).
    level = _configure_logging(_settings(args), args.verbose, quiet=False)
    print(
        f"Agentic Extractor on http://{args.host}:{args.port}  (API docs: /api/docs)",
        file=sys.stderr,
    )
    uvicorn.run(
        create_app(), host=args.host, port=args.port, log_level=level.lower(), log_config=None
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="agx", description="Agentic document extraction: scanned PDF form -> schema JSON."
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    strategies = list(STRATEGIES)
    p = sub.add_parser("extract", help="extract one PDF to JSON")
    p.add_argument("input", type=Path)
    p.add_argument("-o", "--output", help="output JSON path (default: stdout)")
    p.add_argument("-r", "--report", help="write the run report (provenance, issues, trace)")
    p.add_argument("-s", "--strategy", choices=strategies)
    p.add_argument("--fail-on-error", action="store_true", help="exit 3 if any error issue")
    _common(p)
    p.set_defaults(func=cmd_extract)

    p = sub.add_parser("eval", help="run the golden-set evaluation suite")
    p.add_argument(
        "--suite",
        type=Path,
        help="the eval suite (default: $AGX_SUITE, else evals/suite.yaml in the project)",
    )
    p.add_argument("-s", "--strategy", choices=strategies)
    p.add_argument("--case", action="append", help="only run this case id (repeatable)")
    p.add_argument(
        "--out-dir",
        type=Path,
        help="where the reports go (default: evals/reports/latest in the project; a path given "
        "here is relative to the current folder, as every path typed on the command line is)",
    )
    p.add_argument(
        "--repeat",
        type=_repeats,
        default=1,
        metavar="N",
        help=f"run each case N times (1-{MAX_EVAL_REPEATS}), each a fresh model call; report the "
        "mean, min and max, and gate every repeat",
    )
    p.add_argument("--baseline", help="fail on fields that regressed vs this results JSON")
    p.add_argument(
        "--update-baseline",
        metavar="PATH",
        help="save this run as the baseline (only a passing run over every case)",
    )
    p.add_argument("--force", action="store_true", help="update the baseline even so")
    p.add_argument("--show-correct", action="store_true", help="list correct fields too")
    _common(p)
    p.set_defaults(func=cmd_eval)

    p = sub.add_parser("validate", help="validate a JSON file against the form's output contract")
    p.add_argument("json_file", type=Path)
    _common(p)  # -c/--set choose the profile, and so the form
    p.set_defaults(func=cmd_validate)

    p = sub.add_parser("serve", help="web app + REST API (needs the [server] extra)")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("-c", "--config", type=Path, help="the app's default profile (sets AGX_CONFIG)")
    p.add_argument("-v", "--verbose", action="count", default=0, help="-v INFO, -vv DEBUG")
    p.add_argument(
        "--insecure",
        action="store_true",
        help="listen on a non-loopback --host without AGX_API_TOKEN (the API is then open "
        "to anyone who can reach it: inside a container whose port is published on loopback)",
    )
    p.set_defaults(func=cmd_serve)

    p = sub.add_parser("handoff", help="list model requests waiting for a hand-off answer")
    p.add_argument("--dir", help="hand-off folder (default: vlm.handoff_dir)")
    p.add_argument("--check", action="store_true", help="exit 1 if any request is waiting")
    p.add_argument(
        "--keep",
        action="store_true",
        help="move answered requests into the first vlm.handoff_answers folder",
    )
    p.add_argument(
        "--unused",
        action="store_true",
        help="list the kept answers no run read since --forget-used (with --check: exit 1 "
        "if there are any)",
    )
    p.add_argument(
        "--forget-used",
        action="store_true",
        help="clear the record of kept answers read, before running the hand-off evals",
    )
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
    load_dotenv(project_root() / ".env")  # keys and folders, as the server reads them
    try:
        code: int = args.func(args)
    except USER_MISTAKES as exc:
        # A mistake in what was asked for (see errors.py), not a crash: one line. Anything
        # else is a bug and keeps its traceback.
        print(f"error: {one_line(exc)}", file=sys.stderr)
        return EXIT_USAGE
    return code


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
