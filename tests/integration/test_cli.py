from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
import yaml

from agentic_extractor.cli import JsonLogFormatter, main

ROOT = Path(__file__).resolve().parents[2]


def offline(tmp_path: Path) -> list[str]:
    return ["--set", "pipeline.strategy=rules", "--set", f"ocr.cache_dir={tmp_path / 'ocr'}"]


def test_extract_writes_output_and_report(
    tmp_path: Path, small_pdf: Path, small_golden: Any
) -> None:
    out, report = tmp_path / "out.json", tmp_path / "report.json"
    code = main(["extract", str(small_pdf), "-o", str(out), "-r", str(report), *offline(tmp_path)])
    assert code == 0
    assert json.loads(out.read_text("utf-8")) == small_golden
    assert json.loads(report.read_text("utf-8"))["summary"]["fields_extracted"] == 19


def test_validate_command(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    good = ROOT / "evals" / "golden" / "DataExtraction.golden.json"
    assert main(["validate", str(good)]) == 0
    bad = tmp_path / "bad.json"
    bad.write_text(json.dumps({"donor_details": {"deceased": "no"}}), encoding="utf-8")
    assert main(["validate", str(bad)]) == 1
    assert "is not of type 'boolean'" in capsys.readouterr().out


def test_config_command_prints_effective_yaml(capsys: pytest.CaptureFixture[str]) -> None:
    assert main(["config", "--set", "vlm.model=claude-sonnet-5-5", "-s", "hybrid"]) == 0
    printed = yaml.safe_load(capsys.readouterr().out)
    assert printed["vlm"]["model"] == "claude-sonnet-5-5"
    assert printed["pipeline"]["strategy"] == "hybrid"


def test_eval_command_on_digital_case(tmp_path: Path) -> None:
    out_dir = tmp_path / "eval"
    baseline = tmp_path / "baseline.json"
    args = [
        "eval",
        "--case",
        "small-digital-form",
        "--out-dir",
        str(out_dir),
        "--suite",
        str(ROOT / "evals" / "suite.yaml"),
        *offline(tmp_path),
    ]
    # One case only (the scan is slow), so the baseline needs --force.
    assert main([*args, "--update-baseline", str(baseline), "--force"]) == 0
    results = json.loads((out_dir / "eval_results.json").read_text("utf-8"))
    assert results["passed"] and results["cases"][0]["metrics"]["f1"] == 1.0
    assert (out_dir / "eval_report.md").read_text("utf-8").startswith("## Extraction eval")
    assert (out_dir / "outputs" / "small-digital-form.output.json").exists()
    assert main([*args, "--baseline", str(baseline)]) == 0  # no regressions vs itself


def test_eval_with_a_mistyped_case_fails(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    args = ["eval", "--case", "small-digtal-form", "--out-dir", str(tmp_path / "eval")]
    assert main([*args, *offline(tmp_path)]) == 2
    assert "unknown case(s) small-digtal-form" in capsys.readouterr().err
    assert not (tmp_path / "eval").exists()


def test_json_logs_stay_valid_json_whatever_the_message() -> None:
    import logging

    record = logging.LogRecord("x", logging.INFO, "f", 1, 'said "%s"\n', ("hi",), None)
    entry = json.loads(JsonLogFormatter().format(record))
    assert entry["msg"] == 'said "hi"\n' and entry["level"] == "INFO"


def test_user_mistakes_get_one_line_and_exit_2(
    tmp_path: Path, small_pdf: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["extract", str(tmp_path / "missing.pdf")]) == 2
    assert main(["extract", str(small_pdf), "--set", "ocr.dpi=abc"]) == 2
    missing = "pipeline.template=configs/missing.yaml"
    assert main(["extract", str(small_pdf), "--set", missing, *offline(tmp_path)]) == 2
    err = capsys.readouterr().err
    assert "file not found" in err and "ocr.dpi" in err and "Traceback" not in err
    # Named as the project's file it looked for, whatever folder agx was run in.
    assert f"template file {ROOT / 'configs' / 'missing.yaml'} does not exist" in err


def test_validating_a_file_that_is_not_json_is_a_one_line_mistake(
    tmp_path: Path, small_pdf: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    text = tmp_path / "notes.txt"
    text.write_text("not json at all", encoding="utf-8")
    assert main(["validate", str(text)]) == 2
    assert main(["validate", str(small_pdf)]) == 2  # binary: not even UTF-8
    err = capsys.readouterr().err
    assert err.count("is not a JSON document") == 2 and "Traceback" not in err
    assert all(line.startswith("error: ") for line in err.splitlines())


def test_a_template_whose_form_is_not_installed_is_a_one_line_mistake(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    from agentic_extractor.forms import form_contract

    bundled = form_contract("aj_bell_bare_trust").template_resource
    assert bundled is not None
    layout = yaml.safe_load(bundled.read_text(encoding="utf-8"))
    template = tmp_path / "other.yaml"
    template.write_text(yaml.safe_dump({**layout, "id": "no_such_form"}), encoding="utf-8")
    doc = tmp_path / "doc.json"
    doc.write_text("{}", encoding="utf-8")
    assert main(["validate", str(doc), "--set", f"pipeline.template={template}"]) == 2
    err = capsys.readouterr().err
    assert err.startswith("error: no output contract for template 'no_such_form'")
    assert len(err.splitlines()) == 1


def test_the_baseline_is_only_replaced_by_a_full_passing_run(tmp_path: Path) -> None:
    baseline = tmp_path / "baseline.json"
    run = ["eval", *offline(tmp_path), "--out-dir", str(tmp_path / "out")]
    smoke = ["--suite", str(ROOT / "evals" / "smoke.yaml")]
    # Some cases only: refused before anything runs.
    partial = [*run, *smoke, "--case", "small-digital-form", "--update-baseline", str(baseline)]
    assert main(partial) == 2 and not baseline.exists()
    # A run that fails its gates is not saved.
    strict = tmp_path / "strict.yaml"
    text = (ROOT / "evals" / "smoke.yaml").read_text(encoding="utf-8")
    text = text.replace("rules:  {min_f1: 1.0", "rules:  {min_f1: 1.1")  # a gate no run meets
    text = text.replace("../data/", f"{(ROOT / 'data').as_posix()}/")
    text = text.replace("golden/", f"{(ROOT / 'evals' / 'golden').as_posix()}/")
    strict.write_text(text, encoding="utf-8")
    assert main([*run, "--suite", str(strict), "--update-baseline", str(baseline)]) == 1
    assert not baseline.exists()
    # A full passing run is.
    assert main([*run, *smoke, "--update-baseline", str(baseline)]) == 0 and baseline.exists()


def test_validate_checks_the_forms_schema_and_typed_model(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    doc = tmp_path / "doc.json"
    doc.write_text(json.dumps({"nominated_bank_account": {"sort_code": "12-34-5"}}), "utf-8")
    assert main(["validate", str(doc)]) == 1
    out = capsys.readouterr().out
    assert "nominated_bank_account.sort_code" in out and "(pydantic)" in out


def test_handoff_check_fails_while_a_request_waits(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["handoff", "--dir", str(tmp_path), "--check"]) == 0
    waiting = tmp_path / "abc"
    waiting.mkdir()
    body = {"model": "claude-haiku-5-5", "schema_name": "review", "images": []}
    (waiting / "request.json").write_text(json.dumps(body), encoding="utf-8")
    capsys.readouterr()
    assert main(["handoff", "--dir", str(tmp_path), "--check"]) == 1
    # No kept answers: the request is simply new, not a sign that a question changed.
    err = capsys.readouterr().err
    assert "1 request(s) await answers" in err and "no longer match" not in err
    kept = tmp_path.parent / f"{tmp_path.name}-kept"
    (kept / "old").mkdir(parents=True)
    (kept / "old" / "request.json").write_text(json.dumps(body), encoding="utf-8")
    with_kept = ["--set", f"vlm.handoff_answers=[{kept.as_posix()}]"]
    assert main(["handoff", "--dir", str(tmp_path), "--check", *with_kept]) == 1
    # Kept answers for the same model and schema: a question they answered has changed.
    assert "no longer match the questions" in capsys.readouterr().err
    assert main(["handoff", "--dir", str(tmp_path)]) == 0  # listing only
    (waiting / "answer.json").write_text("{}", encoding="utf-8")
    assert main(["handoff", "--dir", str(tmp_path), "--check"]) == 0


def test_a_handoff_eval_whose_questions_changed_says_why(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """A changed question (here a higher review threshold) has no kept answer: the gate fails
    and the eval says why (with no shell needed to run `agx handoff --check` after it, as
    Windows make has none)."""
    args = ["eval", "-c", "configs/handoff-cascade.yaml", "--case", "full-scanned-form"]
    args += ["--set", "pipeline.review_confidence_threshold=0.97"]
    args += ["--set", f"vlm.handoff_dir={tmp_path / 'ask'}"]
    assert main([*args, "--out-dir", str(tmp_path / "out")]) == 1
    assert "no longer match the questions" in capsys.readouterr().err


def test_eval_keeps_agent_logs_out_of_the_scorecard_unless_asked(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    args = ["eval", "--case", "small-digital-form", "--out-dir", str(tmp_path / "eval")]
    args += ["--suite", str(ROOT / "evals" / "suite.yaml"), *offline(tmp_path)]
    assert main(args) == 0
    quiet = capsys.readouterr()
    assert " INFO " not in quiet.err and "## Extraction eval" in quiet.out
    assert main([*args, "-v"]) == 0
    assert " INFO " in capsys.readouterr().err


def test_serve_without_the_server_extra_is_a_setup_mistake(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import sys

    monkeypatch.setitem(sys.modules, "uvicorn", None)  # import uvicorn raises ImportError
    assert main(["serve"]) == 2
    assert "pip install agentic-extractor[server]" in capsys.readouterr().err


def test_a_named_model_profile_without_a_key_stops_before_it_runs(
    tmp_path: Path,
    small_pdf: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """hybrid by name needs its provider's key: exit 2 at once, not a run left unreviewed."""
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)  # no `ant auth login` profile either
    named = ["--set", "pipeline.strategy=hybrid", "--set", f"ocr.cache_dir={tmp_path / 'ocr'}"]
    assert main(["extract", str(small_pdf), *named]) == 2
    assert main(["eval", "--case", "small-digital-form", *named]) == 2
    err = capsys.readouterr().err
    assert err.count("no credentials for vlm.provider anthropic") == 2 and "Traceback" not in err
    auto = ["--set", "pipeline.strategy=auto", "--set", f"ocr.cache_dir={tmp_path / 'ocr'}"]
    assert main(["extract", str(small_pdf), *auto, "-o", str(tmp_path / "out.json")]) == 0


def test_extract_can_write_to_the_null_device(tmp_path: Path, small_pdf: Path) -> None:
    """``-o /dev/null`` (``nul`` on Windows): not a file a rename can replace."""
    import os

    args = ["extract", str(small_pdf), *offline(tmp_path), "-o", os.devnull, "-r", os.devnull]
    assert main(args) == 0


def test_eval_finds_the_projects_suite_from_any_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)  # no evals/ here: the project's suite is still found
    monkeypatch.delenv("AGX_SUITE", raising=False)
    args = ["eval", "--case", "small-digital-form", "--out-dir", str(tmp_path / "out")]
    assert main([*args, *offline(tmp_path)]) == 0


def test_serve_sets_the_apps_default_profile(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("fastapi", reason="needs the server extra")
    import os

    import uvicorn

    served: list[str | None] = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: served.append(os.environ.get("AGX_CONFIG")))
    monkeypatch.delenv("AGX_CONFIG", raising=False)
    profile = ROOT / "configs" / "offline.yaml"
    assert main(["serve", "-c", str(profile)]) == 0
    assert served == [str(profile.resolve())]
    assert main(["serve", "-c", str(tmp_path / "missing.yaml")]) == 2


def test_serve_on_another_interface_needs_a_token_or_insecure(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """``--host 0.0.0.0`` puts an unauthenticated API on the network: refused unless asked."""
    pytest.importorskip("fastapi", reason="needs the server extra")
    import uvicorn

    from agentic_extractor.environment import is_loopback

    served: list[str] = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: served.append(k["host"]))
    monkeypatch.delenv("AGX_API_TOKEN", raising=False)
    monkeypatch.delenv("AGX_INSECURE", raising=False)
    # The container's own command: refused unless its setup says the port is loopback-only.
    assert main(["serve", "--host", "0.0.0.0", "--port", "8000"]) == 2
    assert "AGX_API_TOKEN" in capsys.readouterr().err and not served
    monkeypatch.setenv("AGX_INSECURE", "0")
    assert main(["serve", "--host", "0.0.0.0"]) == 2
    monkeypatch.setenv("AGX_INSECURE", "1")  # as docker-compose.yml and `make docker-run` set
    assert main(["serve", "--host", "0.0.0.0"]) == 0
    monkeypatch.delenv("AGX_INSECURE")
    assert main(["serve", "--host", "0.0.0.0", "--insecure"]) == 0
    monkeypatch.setenv("AGX_API_TOKEN", "a-token")
    assert main(["serve", "--host", "192.168.1.5"]) == 0
    assert served == ["0.0.0.0", "0.0.0.0", "192.168.1.5"]
    assert all(map(is_loopback, ["127.0.0.1", "localhost", "::1", "[::1]", "127.0.0.2"]))
    assert not any(map(is_loopback, ["0.0.0.0", "192.168.1.5", "example.com"]))


def test_the_cli_reads_the_projects_env_file_without_overriding(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / ".env").write_text("AGX__OCR__DPI=150\nAGX__OCR__MIN_TEXT_LAYER_CHARS=7\n")
    monkeypatch.setenv("AGX_PROJECT_ROOT", str(tmp_path))
    monkeypatch.delenv("AGX__OCR__DPI", raising=False)
    monkeypatch.setenv("AGX__OCR__MIN_TEXT_LAYER_CHARS", "9")  # set already: kept
    assert main(["config"]) == 0
    ocr = yaml.safe_load(capsys.readouterr().out)["ocr"]
    assert ocr["dpi"] == 150 and ocr["min_text_layer_chars"] == 9


def test_relative_folders_are_the_projects_wherever_agx_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The CLI rebases the caches and hand-off folders on the project, as the server does."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("AGX_PROJECT_ROOT", raising=False)
    for name in ("AGX__OCR__CACHE_DIR", "AGX__VLM__CACHE_DIR", "AGX__VLM__HANDOFF_DIR"):
        monkeypatch.delenv(name, raising=False)
    assert main(["config", "-c", str(ROOT / "configs" / "handoff-cascade.yaml")]) == 0
    settings = yaml.safe_load(capsys.readouterr().out)
    assert settings["ocr"]["cache_dir"] == str(ROOT / ".cache" / "ocr")
    assert settings["vlm"]["handoff_answers"] == [str(ROOT / "evals" / "handoff")]
    # A run report shows them relative again: no machine's folder names in it.
    report = tmp_path / "report.json"
    args = ["extract", str(ROOT / "data" / "DataExtractionSmallForTest.pdf"), "-s", "rules"]
    assert main([*args, "-o", str(tmp_path / "out.json"), "-r", str(report)]) == 0
    shown = json.loads(report.read_text(encoding="utf-8"))["config"]
    assert shown["ocr"]["cache_dir"] == ".cache/ocr"


def test_the_cli_says_which_profile_agx_config_chose(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("AGX_CONFIG", "configs/offline.yaml")
    monkeypatch.chdir(tmp_path)  # not the project: AGX_CONFIG is the project's
    assert main(["config"]) == 0
    assert "profile: configs/offline.yaml (from AGX_CONFIG)" in capsys.readouterr().err


def test_a_missing_input_is_one_line_not_a_traceback(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["extract", str(tmp_path / "nope.pdf"), *offline(tmp_path)]) == 2
    assert capsys.readouterr().err.strip().startswith("error: file not found:")
    assert main(["extract", str(tmp_path / "nope.pdf"), "-o", str(tmp_path / "no" / "x.json")]) == 2


def test_a_template_file_is_found_under_the_project_from_any_folder(
    tmp_path: Path, small_pdf: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``pipeline.template`` given as a relative YAML path is the project's, like its folders."""
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)
    template = "src/agentic_extractor/forms/aj_bell_bare_trust/template.yaml"
    out = tmp_path / "out.json"
    args = ["extract", str(small_pdf), *offline(tmp_path), "--set", f"pipeline.template={template}"]
    assert main([*args, "-o", str(out)]) == 0
    assert out.is_file()


@pytest.mark.parametrize("n", ["0", "21", "x"])
def test_eval_refuses_a_repeat_count_out_of_range(n: str) -> None:
    with pytest.raises(SystemExit) as exit_:
        main(["eval", "--repeat", n])
    assert exit_.value.code == 2


def test_extracting_a_file_that_is_not_a_pdf_is_a_usage_mistake(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """Exit 2 with a reason, never an empty document and exit 0."""
    out = tmp_path / "out.json"
    assert main(["extract", str(ROOT / "README.md"), *offline(tmp_path), "-o", str(out)]) == 2
    assert "not a PDF" in capsys.readouterr().err and not out.exists()


def test_pages_that_are_not_the_form_fail_the_extract_without_asking(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """A PDF of something else gives an empty document: exit 3 even without --fail-on-error."""
    import pymupdf

    new_pdf: Any = pymupdf.open  # PyMuPDF is untyped
    doc = new_pdf()
    doc.new_page().insert_text((72, 72), "A shopping list: milk, bread, eggs.")
    other = tmp_path / "other.pdf"
    doc.save(other)
    args = ["extract", str(other), *offline(tmp_path), "-o", str(tmp_path / "o.json")]
    assert main(args) == 3
    assert "TEMPLATE_MISMATCH" in capsys.readouterr().err


def _encrypted_pdf(path: Path) -> Path:
    import pymupdf

    new_pdf: Any = pymupdf.open  # PyMuPDF is untyped
    doc = new_pdf()
    doc.new_page()
    path.write_bytes(doc.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="u", owner_pw="o"))
    return path


def test_a_damaged_or_encrypted_pdf_is_a_usage_mistake_not_a_crash(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    damaged = tmp_path / "damaged.pdf"
    damaged.write_bytes(b"%PDF-1.4 garbage")
    for pdf, why in (
        (damaged, "damaged, encrypted or not a PDF"),
        (_encrypted_pdf(tmp_path / "locked.pdf"), "encrypted"),
    ):
        assert main(["extract", str(pdf), *offline(tmp_path), "-o", str(tmp_path / "o.json")]) == 2
        err = capsys.readouterr().err
        assert f"{pdf.name} cannot be read" in err and why in err and "Traceback" not in err


def test_a_missing_report_folder_is_named_before_anything_is_written(
    tmp_path: Path, small_pdf: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "out.json"
    report = tmp_path / "no-such-folder" / "out.report.json"
    args = ["extract", str(small_pdf), *offline(tmp_path), "-o", str(out), "-r", str(report)]
    assert main(args) == 2
    assert "folder not found" in capsys.readouterr().err
    assert not out.exists()  # -o is not written when -r cannot be


def test_serve_logs_as_its_profile_says(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The profile's logging section (level, JSON lines) and -v apply to the server and to
    uvicorn's own loggers, as to every other command."""
    pytest.importorskip("fastapi", reason="needs the server extra")
    import logging

    import uvicorn

    from agentic_extractor.cli import JsonLogFormatter

    runs: list[dict[str, Any]] = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: runs.append(k))
    profile = tmp_path / "quiet.yaml"
    profile.write_text("logging: {level: ERROR, json_format: true}\n", encoding="utf-8")
    assert main(["serve", "-c", str(profile)]) == 0
    assert runs[-1]["log_level"] == "error" and runs[-1]["log_config"] is None
    root = logging.getLogger()
    assert root.level == logging.ERROR
    assert isinstance(root.handlers[0].formatter, JsonLogFormatter)
    assert main(["serve", "-c", str(profile), "-v"]) == 0
    assert runs[-1]["log_level"] == "info" and root.level == logging.INFO


def test_a_pdf_whose_header_follows_a_few_stray_bytes_is_still_a_pdf(
    tmp_path: Path, small_pdf: Path
) -> None:
    """The format allows the %PDF- header anywhere in the first 1 KB."""
    from agentic_extractor.reading.pdf import looks_like_pdf

    shifted = tmp_path / "shifted.pdf"
    shifted.write_bytes(b"\xef\xbb\xbf  \r\n" + small_pdf.read_bytes())
    assert looks_like_pdf(shifted.read_bytes()) and not looks_like_pdf(b" " * 1024 + b"%PDF-1.7")
    assert main(["extract", str(shifted), *offline(tmp_path), "-o", str(tmp_path / "o.json")]) == 0


def test_auto_with_a_key_says_on_stderr_that_the_run_is_paid(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A key in the project's .env turns `auto` into a model run: one line says so, not only a
    log line a quiet CLI hides."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-a-real-key")
    auto = ["--set", "pipeline.strategy=auto", "--set", "vlm.model=claude-haiku-5-5"]
    assert main(["extract", str(tmp_path / "missing.pdf"), *auto]) == 2  # stops before a call
    err = capsys.readouterr().err
    assert "paid run" in err and "anthropic (claude-haiku-5-5)" in err
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)  # no `ant auth login` profile either
    assert main(["extract", str(tmp_path / "missing.pdf"), *auto]) == 2
    assert "paid run" not in capsys.readouterr().err
