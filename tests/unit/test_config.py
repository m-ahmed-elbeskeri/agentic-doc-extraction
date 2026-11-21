from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from pydantic import ValidationError

from agentic_extractor.config import Settings, env_overrides, load_settings, parse_overrides

ROOT = Path(__file__).resolve().parents[2]


def test_defaults() -> None:
    s = load_settings(environ={})
    assert s.pipeline.strategy == "auto"
    assert s.vlm.provider == "anthropic"
    assert s.vlm.model == "claude-opus-5-5"
    assert s.ocr.engine == "rapidocr"


def test_precedence_file_then_env_then_overrides(tmp_path: Path) -> None:
    cfg = tmp_path / "c.yaml"
    cfg.write_text("ocr: {dpi: 250}\nvlm: {model: from-file, effort: low}\n", encoding="utf-8")
    env = {"AGX__VLM__MODEL": "from-env", "AGX__OCR__WORKERS": "2"}
    s = load_settings(cfg, ["vlm.effort=max"], environ=env)
    assert s.ocr.dpi == 250  # file
    assert s.vlm.model == "from-env"  # env beats file
    assert s.ocr.workers == 2  # env values are typed
    assert s.vlm.effort == "max"  # explicit override beats everything


def test_config_file_from_env_var(tmp_path: Path) -> None:
    cfg = tmp_path / "c.yaml"
    cfg.write_text("pipeline: {strategy: vlm}\n", encoding="utf-8")
    assert load_settings(environ={"AGX_CONFIG": str(cfg)}).pipeline.strategy == "vlm"


def test_unknown_keys_are_rejected() -> None:
    with pytest.raises(ValidationError):
        load_settings(overrides=["ocr.dppi=300"], environ={})


def test_invalid_values_are_rejected() -> None:
    with pytest.raises(ValidationError):
        load_settings(overrides=["pipeline.strategy=magic"], environ={})


def test_parse_overrides_nested() -> None:
    assert parse_overrides(["a.b.c=1", "a.d=true"]) == {"a": {"b": {"c": 1}, "d": True}}
    with pytest.raises(ValueError, match=r"section\.key=value"):
        parse_overrides(["oops"])


def test_env_overrides_ignores_unrelated_vars() -> None:
    assert env_overrides({"PATH": "x", "AGX__OCR__DPI": "300"}) == {"ocr": {"dpi": 300}}


@pytest.mark.parametrize("path", sorted((ROOT / "configs").glob("*.yaml")), ids=lambda p: p.name)
def test_shipped_config_profiles_are_valid(path: Path) -> None:
    load_settings(path, environ={})


def test_default_profile_matches_code_defaults() -> None:
    """configs/default.yaml documents every setting; it must not drift from the code."""
    documented = yaml.safe_load((ROOT / "configs" / "default.yaml").read_text(encoding="utf-8"))
    code = Settings().model_dump(mode="json")
    # The profile block is a label, not a setting.
    assert documented.pop("profile")["name"] == code.pop("profile")["name"]
    assert documented == code


@pytest.mark.parametrize("path", sorted((ROOT / "configs").glob("*.yaml")), ids=lambda p: p.name)
def test_every_profile_is_named_and_described(path: Path) -> None:
    profile = load_settings(path, environ={}).profile
    assert (profile.name and profile.name != "Defaults") or path.name == "default.yaml"
    assert len(profile.description) > 20
