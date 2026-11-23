"""OCR plumbing: the process-wide budget, shared engines, answer re-reads and atomic caches."""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import numpy as np
import pytest

from agentic_extractor.agents.regions import AnswerRegionReader, answer_region
from agentic_extractor.config import OcrConfig
from agentic_extractor.core.records import BBox, RGBImage
from agentic_extractor.core.template import Match
from agentic_extractor.files import write_json_atomic
from agentic_extractor.ocr_engines import LazyOcrEngine, shared_engine
from agentic_extractor.ocr_engines.base import OcrEngine, RawLine
from agentic_extractor.ocr_engines.budget import OcrBudget


class ScriptedEngine(OcrEngine):
    """Returns the same lines for every image, and counts calls."""

    name = "scripted"

    def __init__(self, lines: list[RawLine]) -> None:
        self.lines = lines
        self.calls = 0

    def recognize(self, image: RGBImage) -> list[RawLine]:
        self.calls += 1
        return list(self.lines)


def test_budget_is_shared_by_callers_with_different_limits() -> None:
    budget = OcrBudget()
    peak = 0
    lock = threading.Lock()

    def work(limit: int) -> None:
        nonlocal peak
        with budget.slot(limit):
            with lock:
                peak = max(peak, budget.busy)
            time.sleep(0.02)

    threads = [threading.Thread(target=work, args=(2 if i % 2 else 3,)) for i in range(12)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert peak <= 3  # one count across both limits, never 2 + 3
    assert budget.busy == 0


def test_a_caller_with_a_small_limit_is_not_starved() -> None:
    """Callers allowed 4 at once keep the count at 1 or more; one allowed only 1 still gets
    its turn, because waiters are served in the order they came."""
    budget = OcrBudget()
    stop = threading.Event()
    served = threading.Event()

    def busy() -> None:
        while not stop.is_set():
            with budget.slot(4):
                time.sleep(0.005)

    workers = [threading.Thread(target=busy) for _ in range(4)]
    for t in workers:
        t.start()
    time.sleep(0.05)

    def small() -> None:
        with budget.slot(1):
            served.set()

    waiter = threading.Thread(target=small)
    waiter.start()
    try:
        assert served.wait(5), "a limit-1 caller never got a slot"
    finally:
        stop.set()
        for t in [*workers, waiter]:
            t.join()
    assert budget.busy == 0


def test_shared_engine_is_one_object_per_engine_configuration() -> None:
    a = shared_engine(OcrConfig(dpi=200, cross_check=True))
    b = shared_engine(OcrConfig(dpi=300))  # dpi and cross-check do not change the engine
    c = shared_engine(OcrConfig(workers=3))
    assert a is b and a is not c and isinstance(a, LazyOcrEngine)


def test_lazy_engine_builds_nothing_until_used() -> None:
    # Settings refuse an unknown engine (below); built past that check, the lazy engine still
    # does nothing until it is used.
    engine = LazyOcrEngine(OcrConfig.model_construct(engine="no-such-engine"))
    with pytest.raises(ValueError, match="unknown OCR engine"):  # using it does
        engine.recognize(np.zeros((4, 4, 3), dtype=np.uint8))


def test_an_unknown_engine_is_refused_when_the_settings_are_checked() -> None:
    from agentic_extractor.errors import ConfigError
    from agentic_extractor.loading import load_settings
    from agentic_extractor.registries import check_settings

    with pytest.raises(ConfigError, match="unknown OCR engine 'no-such-engine'"):
        check_settings(load_settings(overrides=["ocr.engine=no-such-engine"], environ={}))
    known = check_settings(load_settings(overrides=["ocr.engine=tesseract"], environ={}))
    assert known.ocr.engine == "tesseract"


def test_answer_region_pads_and_clamps() -> None:
    region = answer_region(BBox(0.0, 0.5, 0.999, 0.6))
    assert region.x0 == 0.0 and region.x1 == 1.0
    assert region.y0 == 0.5 - 0.025 and region.y1 == 0.6 + 0.025


def test_region_reader_filters_labels_and_caches(tmp_path: Path, small_pdf: Path) -> None:
    engine = ScriptedEngine(
        [
            RawLine("Surname", 0, 0, 10, 5, 0.99),  # a printed label the crop caught
            RawLine("Doe", 0, 10, 10, 15, 0.9),
        ]
    )
    config = OcrConfig(cache_dir=str(tmp_path / "ocr"))
    labels = [Match(match="surname")]
    box = BBox(0.2, 0.2, 0.4, 0.25)
    with AnswerRegionReader(config, engine, small_pdf, labels) as reader:
        assert [ln["text"] for ln in reader.read_answer(1, box)] == ["Doe"]
        assert [ln["text"] for ln in reader.read_answer(1, box)] == ["Doe"]
        cache_file = tmp_path / "ocr" / reader.cache_name(1, answer_region(box))
    assert engine.calls == 1  # the second read came from the cache
    assert len(json.loads(cache_file.read_text("utf-8"))) == 2


def test_kept_ocr_results_are_read_before_the_cache_and_the_engine(
    tmp_path: Path, small_pdf: Path
) -> None:
    """The bundled PDFs' results are kept in evals/ocr so every platform reads the same text:
    a kept result wins over the cache, and nothing is OCR'd or cached for it."""
    from agentic_extractor.agents.regions import AnswerRegionReader

    engine = ScriptedEngine([RawLine("from the engine", 0, 0, 10, 5, 0.9)])
    kept, cache = tmp_path / "kept", tmp_path / "cache"
    config = OcrConfig(cache_dir=str(cache), kept_results=[str(kept)])
    region = BBox(0.2, 0.2, 0.4, 0.25)
    with AnswerRegionReader(config, engine, small_pdf, []) as reader:
        name = reader.cache_name(1, region)
        write_json_atomic(kept / name, [{"text": "kept", "conf": 0.9}])
        write_json_atomic(cache / name, [{"text": "cached", "conf": 0.9}])
        assert [ln["text"] for ln in reader.read(1, region)] == ["kept"]
        (kept / name).unlink()
        assert [ln["text"] for ln in reader.read(1, region)] == ["cached"]
    assert engine.calls == 0


def test_atomic_write_replaces_whole_files_and_leaves_no_temp(tmp_path: Path) -> None:
    target = tmp_path / "deep" / "entry.json"
    write_json_atomic(target, {"a": 1})
    write_json_atomic(target, [1, 2, 3])
    assert json.loads(target.read_text("utf-8")) == [1, 2, 3]
    assert [p.name for p in target.parent.iterdir()] == ["entry.json"]


def test_a_registered_engine_can_replace_a_built_in() -> None:
    from agentic_extractor import ocr_engines

    built_in = ocr_engines.ENGINES._items["tesseract"]
    with pytest.raises(ValueError, match="already registered"):
        ocr_engines.register("tesseract")(lambda cfg: _Recorder())
    try:
        ocr_engines.register("tesseract", replace=True)(lambda cfg: _Recorder())
        assert isinstance(ocr_engines.create_engine(OcrConfig(engine="tesseract")), _Recorder)
    finally:
        ocr_engines.ENGINES._items["tesseract"] = built_in
    with pytest.raises(ValueError, match="registered"):
        ocr_engines.create_engine(OcrConfig(engine="nope"))


class _Recorder(OcrEngine):
    name = "recorder"
    version = "1"

    def recognize(self, image: RGBImage) -> list[RawLine]:
        return []


def test_any_engine_setting_that_changes_the_reading_changes_the_cache_key() -> None:
    from agentic_extractor.ocr_engines import cache_key

    class Engine(_Recorder):
        def __init__(self, lang: str) -> None:
            self.lang = lang

        def cache_identity(self) -> tuple[object, ...]:
            return (*super().cache_identity(), self.lang)

    where = ("file-hash", 1, 200)
    assert cache_key(Engine("eng"), *where) == cache_key(Engine("eng"), *where)
    assert cache_key(Engine("eng"), *where) != cache_key(Engine("deu"), *where)
    assert cache_key(Engine("eng"), *where) != cache_key(Engine("eng"), "file-hash", 2, 200)


def test_a_damaged_cache_entry_reads_as_a_miss(tmp_path: Path) -> None:
    from agentic_extractor.files import read_json_cache

    entry = tmp_path / "page.json"
    assert read_json_cache(entry) is None and read_json_cache(None) is None
    entry.write_text('[{"text": "cut off', encoding="utf-8")
    assert read_json_cache(entry) is None
    write_json_atomic(entry, [{"text": "whole"}])
    assert read_json_cache(entry) == [{"text": "whole"}]


def test_the_ocr_agent_reads_a_page_without_a_text_layer_and_caches_it(
    tmp_path: Path, small_pdf: Path
) -> None:
    """The OCR path (not the text layer), fast: a fake engine, the small PDF read as a scan."""
    from agentic_extractor.agents.ocr import OcrAgent
    from tests.conftest import make_state

    engine = ScriptedEngine([RawLine("Surname", 100, 200, 300, 240, 0.8)])
    config = OcrConfig(use_text_layer=False, dpi=72, cache_dir=str(tmp_path / "ocr"))

    def read() -> list[str]:
        state = make_state()
        state.source = small_pdf
        OcrAgent(config, engine)(state)
        [page] = state.pages
        assert not page.has_text_layer and page.image.shape[2] == 3
        [line] = page.lines
        assert line.confidence == 0.8 and 0 < line.bbox.x0 < line.bbox.x1 < 1
        return [ln.text for ln in page.lines]

    assert read() == ["Surname"] and engine.calls == 1
    assert len(list((tmp_path / "ocr").glob("*.json"))) == 1  # the page's lines, cached
    assert read() == ["Surname"] and engine.calls == 1  # the second run reads the cache


def test_a_stopped_run_stops_between_pages(tmp_path: Path, full_pdf: Path) -> None:
    """Stop is checked between pages and before each page's OCR, not only between agents."""
    from agentic_extractor.agents.ocr import OcrAgent
    from agentic_extractor.core.state import RunStopped
    from tests.conftest import make_state

    engine = ScriptedEngine([RawLine("x", 0, 0, 10, 10, 0.9)])
    state = make_state()
    state.source = full_pdf
    state.stop = threading.Event()
    state.stop.set()
    with pytest.raises(RunStopped):
        OcrAgent(OcrConfig(dpi=72, cache_dir=str(tmp_path / "ocr")), engine)(state)
    assert engine.calls == 0 and not state.pages


def test_rapidocr_reads_a_printed_label(small_pdf: Path) -> None:
    """The real engine and its session pool, on one line of print: the fast suite runs OCR."""
    from agentic_extractor.ocr_engines.rapid import RapidOcrEngine
    from agentic_extractor.reading.pdf import PdfDocument, usable_text_layer

    config = OcrConfig()
    with PdfDocument(small_pdf) as doc:
        label = next(ln for ln in usable_text_layer(doc, 1, config) if ln.text == "Surname")
        page = doc.render(1, 150)
    h, w = page.shape[:2]
    pad = 0.01
    crop = page[
        int((label.bbox.y0 - pad) * h) : int((label.bbox.y1 + pad) * h),
        int((label.bbox.x0 - pad) * w) : int((label.bbox.x1 + pad) * w),
    ]
    lines = RapidOcrEngine(config).recognize(crop.copy())
    assert any(line.text.strip().lower() == "surname" for line in lines), lines


def test_the_tesseract_engine_groups_words_into_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    """With pytesseract stubbed (no binary needed): words of one line become one RawLine, with
    their box and mean confidence; blank words and -1 confidences are dropped."""
    import sys
    import types

    from agentic_extractor.ocr_engines.tesseract import TesseractEngine

    data = {
        "text": ["Jane", "Doe", "", "Surname"],
        "conf": ["90", "70", "-1", "80"],
        "block_num": [1, 1, 1, 2],
        "par_num": [1, 1, 1, 1],
        "line_num": [1, 1, 1, 1],
        "left": [10, 60, 0, 10],
        "top": [5, 6, 0, 40],
        "width": [40, 30, 0, 70],
        "height": [12, 11, 0, 12],
    }
    stub = types.SimpleNamespace(
        Output=types.SimpleNamespace(DICT="dict"),
        image_to_data=lambda image, **kw: data,
        get_tesseract_version=lambda: "5.3.0",
    )
    monkeypatch.setitem(sys.modules, "pytesseract", stub)
    engine = TesseractEngine(OcrConfig(engine="tesseract", tesseract_lang="eng"))
    lines = engine.recognize(np.zeros((60, 120, 3), dtype=np.uint8))
    assert [(ln.text, ln.x0, ln.y0, ln.x1, ln.y1) for ln in lines] == [
        ("Jane Doe", 10, 5, 90, 17),
        ("Surname", 10, 40, 80, 52),
    ]
    assert lines[0].confidence == pytest.approx(0.8)
    assert engine.version == "tesseract==5.3.0" and engine.cache_identity()[-1] == "eng"
