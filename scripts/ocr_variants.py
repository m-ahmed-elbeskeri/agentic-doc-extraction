"""Time OCR settings on every page of a PDF and check whether they change what is read.

An option is safe for accuracy when it reads the same text on every page as the baseline;
everything after OCR is deterministic, so the extraction is then identical too. Options that
change the text need the eval (`agx eval`) to judge them.

    uv run python scripts/ocr_variants.py data/DataExtraction.pdf
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
import pymupdf

BASE = {
    "text_score": 0.3,
    "max_side_len": 2400,
    "intra_op_num_threads": 8,
    "inter_op_num_threads": 1,
}
VARIANTS: dict[str, dict] = {
    "baseline": {},
    "detect at 1600 px": {"det_limit_type": "max", "det_limit_side_len": 1600},
    "detect at 1280 px": {"det_limit_type": "max", "det_limit_side_len": 1280},
    "detect at 960 px": {"det_limit_type": "max", "det_limit_side_len": 960},
    "rec batch 12": {"rec_rec_batch_num": 12},
    "rec batch 3": {"rec_rec_batch_num": 3},
}


def pages(pdf: Path, dpi: int = 200) -> list[np.ndarray]:
    out = []
    with pymupdf.open(pdf) as doc:
        for page in doc:
            pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csRGB, alpha=False)
            out.append(
                np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3).copy()
            )
    return out


def read(engine, images: list[np.ndarray]) -> tuple[float, list[list[str]]]:
    start = time.perf_counter()
    texts = []
    for img in images:
        result, _ = engine(img)
        texts.append(sorted(str(t).strip() for _, t, _ in (result or [])))
    return time.perf_counter() - start, texts


def main() -> int:
    from rapidocr_onnxruntime import RapidOCR

    pdf = Path(sys.argv[1] if len(sys.argv) > 1 else "data/DataExtraction.pdf")
    images = pages(pdf)
    rows = []
    baseline: list[list[str]] | None = None
    for name, extra in VARIANTS.items():
        engine = RapidOCR(**{**BASE, **extra})
        engine(images[0])  # warm up
        seconds, texts = read(engine, images)
        if baseline is None:
            baseline = texts
        changed = sum(len(set(a) ^ set(b)) for a, b in zip(baseline, texts, strict=True))
        rows.append({"variant": name, "seconds": round(seconds, 1), "lines_changed": changed})
        print(json.dumps(rows[-1]), flush=True)
    print()
    print("| variant | 8 pages | vs baseline | lines that differ |")
    print("|---|---|---|---|")
    base_s = rows[0]["seconds"]
    for r in rows:
        share = r["seconds"] / base_s
        print(f"| {r['variant']} | {r['seconds']}s | {share:.0%} | {r['lines_changed']} |")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
