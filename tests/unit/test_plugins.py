"""Plug-ins: entry points imported at the first registry lookup, once, broken ones skipped."""

from __future__ import annotations

import contextlib
import importlib.metadata
import logging
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from agentic_extractor import ocr_engines, plugins, vlm
from agentic_extractor.config import OcrConfig, VlmConfig
from agentic_extractor.forms import form_contract
from agentic_extractor.loading import load_settings

PLUGIN = """
from agentic_extractor import ocr_engines, vlm

imports = globals().get("imports", 0) + 1


def _ready(config):
    return True


vlm.register_provider("fake-plugin-vlm", vlm.Provider(lambda config: None, _ready))


@ocr_engines.register("fake-plugin-ocr")
def _engine(config):
    raise RuntimeError("built by the plug-in")
"""


@pytest.fixture
def installed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[list[Any]]:
    """A plug-in module and a broken one, declared as entry points; the registries reset after."""
    (tmp_path / "fake_agx_plugin.py").write_text(PLUGIN, encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path))
    entries = [
        importlib.metadata.EntryPoint("broken", "no_such_agx_plugin_module", plugins.GROUP),
        importlib.metadata.EntryPoint("fake", "fake_agx_plugin", plugins.GROUP),
    ]
    asked: list[Any] = []

    def entry_points(**kwargs: Any) -> list[importlib.metadata.EntryPoint]:
        asked.append(kwargs)
        return entries if kwargs.get("group") == plugins.GROUP else []

    monkeypatch.setattr(importlib.metadata, "entry_points", entry_points)
    monkeypatch.setattr(plugins, "_loaded", False)
    monkeypatch.setattr(vlm.PROVIDERS, "_items", dict(vlm.PROVIDERS._items))
    monkeypatch.setattr(ocr_engines.ENGINES, "_items", dict(ocr_engines.ENGINES._items))
    yield asked
    sys.modules.pop("fake_agx_plugin", None)


def test_a_plugin_registers_before_settings_are_checked(installed: list[Any]) -> None:
    # Loading settings is the first registry lookup: the provider is known by then.
    settings = load_settings(overrides={"vlm": {"provider": "fake-plugin-vlm"}}, environ={})
    assert settings.vlm.provider == "fake-plugin-vlm"
    assert "fake-plugin-vlm" in vlm.providers()
    with pytest.raises(RuntimeError, match="built by the plug-in"):
        ocr_engines.create_engine(OcrConfig(engine="fake-plugin-ocr"))


def test_plugins_load_once_and_a_broken_one_is_skipped_with_its_name(
    installed: list[Any], caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.ERROR, logger=plugins.__name__):
        assert plugins.load_plugins() == ["fake"]
    assert "'broken'" in caplog.text and "no_such_agx_plugin_module" in caplog.text
    assert plugins.load_plugins() == []  # already loaded
    vlm.providers()
    form_contract("aj_bell_bare_trust")
    assert len(installed) == 1  # the entry points were read once
    assert sys.modules["fake_agx_plugin"].imports == 1


@pytest.mark.parametrize(
    "lookup",
    [
        vlm.providers,
        lambda: vlm.credentials_available(VlmConfig()),
        lambda: ocr_engines.create_engine(OcrConfig(engine="fake-plugin-ocr")),
        lambda: form_contract("aj_bell_bare_trust"),
    ],
    ids=["providers", "provider", "ocr engine", "form"],
)
def test_each_registry_loads_plugins_at_its_first_lookup(installed: list[Any], lookup: Any) -> None:
    with contextlib.suppress(RuntimeError):  # the plug-in's engine, built
        lookup()
    assert installed and "fake-plugin-vlm" in vlm.PROVIDERS._items


def test_one_registry_type_backs_every_registry() -> None:
    """The OCR engines, providers, forms, field kinds and derived rules: register, look up,
    list, and refuse a taken name unless replacing."""
    from agentic_extractor.forms import contract
    from agentic_extractor.plugins import Registry
    from agentic_extractor.reading import derived_rules, kinds

    for registry in (
        ocr_engines.ENGINES, vlm.PROVIDERS, contract.FORMS, kinds.KINDS, derived_rules.RULES,
    ):  # fmt: skip
        assert isinstance(registry, Registry) and registry.names()
    things: Registry[int] = Registry("a thing", plugins=False)
    things.register("one", 1)
    with pytest.raises(ValueError, match="a thing named 'one' is already registered"):
        things.register("one", 2)
    things.register("one", 3, replace=True)
    assert (things.get("one"), things.get("two"), things.names()) == (3, None, ["one"])
