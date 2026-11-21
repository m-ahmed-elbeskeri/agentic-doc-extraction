"""Does a second, independent OCR read of each answer agree with the first?

For every text field read from a scanned page, re-read just its answer region at the re-read
resolution (`ocr.reread_dpi`) and compare the two readings, canonicalised as the scorer does.
Prints one row per field with whether the field is actually right, so you can see whether
"the two reads disagree" picks out the wrong fields (a good review signal) or fires on right
ones too (noise).

    uv run python scripts/ocr_agreement.py [PDF] [GOLDEN]   # defaults: the scanned form
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from agentic_extractor import ExtractionPipeline, load_settings
from agentic_extractor.agents.regions import AnswerRegionReader, scanned_text_answers
from agentic_extractor.core.records import squash
from agentic_extractor.evaluation import compare_documents, field_kinds
from agentic_extractor.ocr_engines import shared_engine
from agentic_extractor.reading.normalize import normalize


def main() -> int:
    pdf = Path(sys.argv[1] if len(sys.argv) > 1 else "data/DataExtraction.pdf")
    default_golden = "evals/golden/DataExtraction.golden.json"
    golden = Path(sys.argv[2] if len(sys.argv) > 2 else default_golden)
    settings = load_settings(None, {"pipeline": {"strategy": "rules"}})
    result = ExtractionPipeline(settings).run(pdf)
    state = result.state
    scores = {
        f.path: f.status.value
        for f in compare_documents(
            json.loads(golden.read_text("utf-8")),
            result.document,
            [],
            kinds=field_kinds(state.template),
        ).fields
    }
    engine = shared_engine(settings.ocr)
    labels = state.template.label_vocabulary()
    rows = []
    with AnswerRegionReader(settings.ocr, engine, pdf, labels) as reader:
        for spec, cand in scanned_text_answers(state):
            if not cand.bbox or cand.value is None:
                continue
            lines = reader.read_answer(cand.page or 1, cand.bbox)
            second = " ".join(ln["text"] for ln in lines)
            # Compare after the same normalisation the first read went through, so
            # "UK" and "United Kingdom" or "01234 567891" and "01234567891" agree.
            again = normalize(spec.normalize, second, settings.normalization)
            canon = again.value if again.ok and again.value is not None else second
            same = squash(str(canon)) == squash(str(cand.value))
            path = cand.path
            rows.append(
                (path, scores.get(path, "?"), same, str(cand.value), second, cand.confidence)
            )
    print(f"{'field':58} {'scored':8} {'agree':6} first | second")
    for path, status, same, first, second, conf in rows:
        print(f"{path[:58]:58} {status:8} {same!s:6} {first!r} | {second!r} ({conf:.2f})")
    wrong = [r for r in rows if r[1] != "correct"]
    right = [r for r in rows if r[1] == "correct"]
    print()
    print(f"wrong fields where the reads disagree: {sum(not r[2] for r in wrong)} / {len(wrong)}")
    print(f"right fields where the reads disagree: {sum(not r[2] for r in right)} / {len(right)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
