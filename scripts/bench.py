"""Throughput, latency and memory of the offline pipeline under concurrent load.

Each concurrency level runs in a fresh process (so model loading and peak memory are measured
cleanly) with the OCR cache off (so every document is a cold extraction). Within a level, N
documents are extracted at once on threads, which is how the web server runs requests.

    uv run python scripts/bench.py --pdf data/DataExtraction.pdf --levels 1 2 4
    uv run python scripts/bench.py --pdf data/DataExtraction.pdf --levels 1 --dpi 150 --workers 8

Prints one JSON line per level and a table at the end.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any


def one_level(
    pdfs: list[Path], level: int, dpi: int, workers: int, threads: int | None
) -> dict[str, Any]:
    import psutil  # type: ignore[import-untyped]  # a dev dependency (pyproject.toml)

    if threads:
        # ONNX Runtime reads these at session creation; set before the engine loads.
        os.environ["OMP_NUM_THREADS"] = str(threads)
    from agentic_extractor.loading import load_settings
    from agentic_extractor.pipeline import ExtractionPipeline

    # Cold: no cache, and not the OCR results kept for the bundled PDFs (evals/ocr) either.
    ocr: dict[str, Any] = {"cache_dir": None, "kept_results": [], "dpi": dpi, "workers": workers}
    overrides: dict[str, Any] = {
        "pipeline": {"strategy": "rules"},
        "ocr": ocr,
        "tracing": {"enabled": False},
    }
    if threads:
        ocr["rapidocr_options"] = {
            "text_score": 0.3,
            "max_side_len": 2400,
            "intra_op_num_threads": threads,
            "inter_op_num_threads": 1,
        }
    settings = load_settings(None, overrides)
    proc = psutil.Process()
    base_rss = proc.memory_info().rss
    peak = [base_rss]
    stop = threading.Event()

    def sample() -> None:
        while not stop.is_set():
            peak[0] = max(peak[0], proc.memory_info().rss)
            time.sleep(0.1)

    sampler = threading.Thread(target=sample, daemon=True)
    sampler.start()
    jobs = [pdfs[i % len(pdfs)] for i in range(level)]
    latencies: list[float] = []
    timings: list[dict[str, float]] = []
    pages = 0

    def run(pdf: Path) -> None:
        nonlocal pages
        start = time.perf_counter()
        result = ExtractionPipeline(settings).run(pdf)
        latencies.append(time.perf_counter() - start)
        timings.append(dict(result.state.timings))
        pages += len(result.state.pages)

    proc.cpu_percent(None)
    wall_start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=level) as pool:
        list(pool.map(run, jobs))
    wall = time.perf_counter() - wall_start
    cpu = proc.cpu_percent(None) / psutil.cpu_count()
    stop.set()
    sampler.join()
    slowest = {k: round(max(t.get(k, 0) for t in timings), 2) for k in timings[0]}
    return {
        "level": level,
        "docs": level,
        "pages": pages,
        "dpi": dpi,
        "ocr_workers": workers,
        "onnx_threads": threads,
        "wall_s": round(wall, 1),
        "latency_mean_s": round(sum(latencies) / len(latencies), 1),
        "latency_max_s": round(max(latencies), 1),
        "docs_per_min": round(60 * level / wall, 2),
        "pages_per_min": round(60 * pages / wall, 1),
        "peak_rss_mb": round(peak[0] / 2**20),
        "rss_growth_mb": round((peak[0] - base_rss) / 2**20),
        "cpu_percent_of_machine": round(cpu),
        "agent_s_slowest": slowest,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--pdf", action="append", type=Path, required=True)
    ap.add_argument("--levels", nargs="+", type=int, default=[1, 2, 4])
    ap.add_argument("--dpi", type=int, default=200)
    ap.add_argument("--workers", type=int, default=4, help="OCR page workers per document")
    ap.add_argument("--threads", type=int, default=None, help="ONNX threads per OCR session")
    ap.add_argument("--level", type=int, help=argparse.SUPPRESS)  # internal: run one level
    args = ap.parse_args()

    if args.level:
        print(json.dumps(one_level(args.pdf, args.level, args.dpi, args.workers, args.threads)))
        return 0

    rows = []
    for level in args.levels:
        cmd = [
            sys.executable,
            __file__,
            "--level",
            str(level),
            "--dpi",
            str(args.dpi),
            "--workers",
            str(args.workers),
        ]
        if args.threads:
            cmd += ["--threads", str(args.threads)]
        for pdf in args.pdf:
            cmd += ["--pdf", str(pdf)]
        out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout  # noqa: S603 - our own argv
        row = json.loads(out.strip().splitlines()[-1])
        print(json.dumps(row), flush=True)
        rows.append(row)
    print()
    print("| concurrent docs | wall | mean latency | docs/min | pages/min | peak memory | CPU |")
    print("|---|---|---|---|---|---|---|")
    for r in rows:
        print(
            f"| {r['level']} | {r['wall_s']}s | {r['latency_mean_s']}s | {r['docs_per_min']} | "
            f"{r['pages_per_min']} | {r['peak_rss_mb']} MB | {r['cpu_percent_of_machine']}% |"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
