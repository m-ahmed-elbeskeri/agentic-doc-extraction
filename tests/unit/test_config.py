from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from agentic_extractor.config import Settings
from agentic_extractor.errors import ConfigError, MissingFile, SettingsRefused
from agentic_extractor.loading import env_overrides, load_settings, parse_overrides

ROOT = Path(__file__).resolve().parents[2]


def test_defaults() -> None:
    s = load_settings(environ={})
    assert s.pipeline.strategy == "rules"  # offline unless a profile asks for a model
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
    with pytest.raises(SettingsRefused):
        load_settings(overrides=["ocr.dppi=300"], environ={})


def test_invalid_values_are_rejected() -> None:
    with pytest.raises(SettingsRefused):
        load_settings(overrides=["pipeline.strategy=magic"], environ={})


def test_parse_overrides_nested() -> None:
    # Values stay strings (the settings model types them); lists, mappings and null are YAML.
    assert parse_overrides(["a.b.c=1", "a.d=[1, 2]", "a.e=null"]) == {
        "a": {"b": {"c": "1"}, "d": [1, 2], "e": None}
    }
    with pytest.raises(ConfigError, match=r"section\.key=value"):
        parse_overrides(["oops"])


def test_set_values_are_typed_by_the_settings_not_by_yaml() -> None:
    settings = load_settings(
        overrides=["ocr.dpi=300", "ocr.cross_check=true", "vlm.model=0123"], environ={}
    )
    assert settings.ocr.dpi == 300 and settings.ocr.cross_check is True
    assert settings.vlm.model == "0123"  # YAML would have read the octal number 83


def test_set_values_for_untyped_mappings_are_read_as_yaml_scalars() -> None:
    """No field type converts a value inside ``dict[str, Any]``, so YAML does: RapidOCR and
    LiteLLM get numbers and booleans, and the OCR cache key sees the same value either way."""
    settings = load_settings(
        overrides=[
            "ocr.rapidocr_options.text_score=0.5",
            "ocr.rapidocr_options.use_cuda=true",
            "ocr.rapidocr_options.label=0123abc",
            "vlm.litellm_options.temperature=0",
            "vlm.model=0123",
            "normalization.country_aliases.uk=0123",  # dict[str, str]: typed, stays text
        ],
        environ={"AGX__VLM__LITELLM_OPTIONS__TOP_P": "0.9", "AGX__VLM__LITELLM_OPTIONS__SEED": "~"},
    )
    options = settings.ocr.rapidocr_options
    assert options["text_score"] == 0.5 and options["use_cuda"] is True
    assert options["label"] == "0123abc"
    assert settings.vlm.litellm_options == {"temperature": 0, "top_p": 0.9, "seed": None}
    assert settings.vlm.model == "0123"
    assert settings.normalization.country_aliases["uk"] == "0123"
    typed = {"ocr": {"rapidocr_options": {"text_score": 0.5}}}
    from_yaml = load_settings(overrides=typed, environ={})
    assert from_yaml.ocr.rapidocr_options["text_score"] == options["text_score"]


def test_env_overrides_ignores_unrelated_vars() -> None:
    assert env_overrides({"PATH": "x", "AGX__OCR__DPI": "300"}) == {"ocr": {"dpi": "300"}}


@pytest.mark.parametrize("path", sorted((ROOT / "configs").glob("*.yaml")), ids=lambda p: p.name)
def test_shipped_config_profiles_are_valid(path: Path) -> None:
    load_settings(path, environ={})


def test_default_profile_matches_code_defaults() -> None:
    """configs/default.yaml documents every setting; it must not drift from the code."""
    documented = yaml.safe_load((ROOT / "configs" / "default.yaml").read_text(encoding="utf-8"))
    from agentic_extractor.registries import check_settings

    code = check_settings(Settings()).model_dump(mode="json")  # with each form's defaults
    # The profile block is a label, not a setting.
    assert documented.pop("profile")["name"] == code.pop("profile")["name"]
    assert documented == code


@pytest.mark.parametrize("path", sorted((ROOT / "configs").glob("*.yaml")), ids=lambda p: p.name)
def test_every_profile_is_named_and_described(path: Path) -> None:
    profile = load_settings(path, environ={}).profile
    assert (profile.name and profile.name != "Defaults") or path.name == "default.yaml"
    assert len(profile.description) > 20


def test_agx_config_is_relative_to_the_project_not_the_current_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """As the server reads it: a profile saved as the default from the web app works from
    any folder the CLI is run in."""
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)
    monkeypatch.setenv("AGX_PROJECT_ROOT", str(ROOT))
    s = load_settings(environ={"AGX_CONFIG": "configs/offline-crosscheck.yaml"})
    assert s.ocr.cross_check
    with pytest.raises(MissingFile, match=r"nowhere.yaml"):
        load_settings(environ={"AGX_CONFIG": "configs/nowhere.yaml"})


def test_a_refused_setting_names_the_profile_it_is_in(tmp_path: Path) -> None:
    profile = tmp_path / "bad.yaml"
    profile.write_text("pipeline: {strategy: magic}\n", encoding="utf-8")
    with pytest.raises(SettingsRefused, match=r"pipeline\.strategy.*profile bad\.yaml"):
        load_settings(profile, environ={})
    profile.write_text("pipeline: [unclosed\n", encoding="utf-8")
    with pytest.raises(ConfigError, match=r"bad.yaml is not valid YAML"):
        load_settings(profile, environ={})


def test_auto_counts_the_escalation_model_among_the_models_it_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`auto` becomes hybrid only with a key for every model the cascade calls: one for the
    escalation model missing would stop the run half-way, after paying for some of it."""
    from agentic_extractor.pipeline import ExtractionPipeline

    for var in ("OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test")
    cascade = {"provider": "litellm", "model": "gpt-4.1", "escalate_model": "gemini/gemini-2.5-pro"}
    settings = load_settings(
        overrides={"pipeline": {"strategy": "auto"}, "vlm": cascade}, environ={}
    )
    assert [c.model for c in settings.model_configs()] == ["gpt-4.1", "gemini/gemini-2.5-pro"]
    assert ExtractionPipeline(settings).resolve_strategy() == "rules"
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    assert ExtractionPipeline(settings).resolve_strategy() == "hybrid"
