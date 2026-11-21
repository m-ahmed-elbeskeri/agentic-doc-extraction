# Deployment and capacity

Measured on the development machine: 8 physical cores (16 logical), 7 GB RAM, Windows,
CPU only. Reproduce with `uv run python scripts/bench.py --pdf data/DataExtraction.pdf
--levels 1 2 4` (each level runs in a fresh process with the OCR cache off, so every document
is a cold extraction).

## What a document costs

| Document | Pages | OCR | Time (cold) | Peak memory |
|---|---|---|---|---|
| `DataExtractionSmallForTest.pdf` (digital) | 1 | none (text layer) | 0.1 s | 75 MB |
| `DataExtraction.pdf` (scanned) | 8 | 8 pages | 87 s | 1.2 GB |

- **Over 99% of the time is OCR.** Layout, rules, normalisation, validation and synthesis
  together take under half a second.
- **Page count and scan quality drive the cost, not file size.** The scanned PDF is 9.7 MB;
  its cost comes from 8 page images, each OCR'd at 200 dpi (about 10 seconds a page of model
  compute here). A digital PDF with a text layer skips OCR entirely, whatever its size.
- **DPI matters.** 300 dpi took 251 s for the same form and was less accurate
  (`docs/EVALUATION.md`, experiment 9). 200 dpi is the default.
- **Repeats are free.** OCR results are cached by file hash, page, DPI and engine version, so
  re-running the same PDF (for an eval, or a different pipeline profile) skips OCR.
- **The vision-model pipelines add API time** (one request per section in `vlm`, one or two
  review requests in `hybrid`) but no CPU; see the README for estimated costs per 1,000 forms.

## Concurrency

Before tuning, each document OCR'd 4 pages at once and each OCR session used every core, so
one document already oversubscribed the CPU and concurrent documents made it worse:

| Concurrent documents | Before: wall time | Before: memory | Now: wall time | Now: memory |
|---|---|---|---|---|
| 1 | 155 s | 1.5 GB | **87 s** | 1.2 GB |
| 2 | 301 s | 1.9 GB | **171 s** | 1.3 GB |
| 4 | 637 s | 2.4 GB | **353 s** | 1.4 GB |
| Throughput | 0.39 documents/min | | **0.7 documents/min** | |

Two changes, neither of which changes what is read (a cold eval gives the same 40 / 47
fields and F1 0.870):

1. **Bounded ONNX threads.** Each OCR worker gets `physical cores / ocr.workers` threads
   (`ocr.threads_per_worker` overrides it). Two workers of four threads were as fast as four
   workers of four, with half the CPU.
2. **One OCR budget per process.** `ocr.workers` is shared by every document in flight, so
   concurrent requests queue for an OCR slot instead of fighting for cores. Memory stays flat
   as concurrency grows.

A machine like this one sustains about **5.5 scanned pages a minute**, roughly 40 eight-page
forms an hour. More concurrency does not add throughput; it adds latency, so put a queue in
front rather than raising concurrency.

**That is the hardware's limit, not Python's.** "CPU 47%" counts logical cores; the 8
physical cores are busy. Two separate processes extracting one document each took 190 s for
the pair, no better than one process doing both (171 s), and 4 workers of 2 threads gave the
same throughput (175 s for two). So more processes or threads on the same machine do not help;
more machines (or a GPU) do.

## Optimisations tried and rejected

All measured on the 8 scanned pages with `scripts/ocr_variants.py`, which flags any option
that changes the text read (anything that does needs the eval to judge it):

| Option | 8 pages | Text changed | Outcome |
|---|---|---|---|
| Current settings | 81.7 s | | |
| Detect text at 1,600 / 1,280 / 960 px instead of full size | 70–80 s | 198 lines | Rejected: changes what is read |
| Recognise 12 lines per batch instead of 6 | 79.6 s | none | Not worth it (3%, within noise) |
| Recognise 3 lines per batch | 88.3 s | none | Slower |
| Skip pages with no fields | | | Rejected: a page without fields can hold the heading that places the next page's fields |

## Running it

- **One OCR budget per machine.** Run one server process per machine (or per container with
  dedicated cores) and set `AGX__OCR__WORKERS` and `AGX__OCR__THREADS_PER_WORKER` so that
  workers × threads equals the physical cores it may use. In a container, set them
  explicitly: the core count the process sees is the host's, not the container's CPU limit.
- **Memory.** Plan about 1.3 GB per server process under load, plus page images for any
  documents in flight (about 12 MB a page at 200 dpi). The web app no longer keeps page
  images of past runs in memory; it renders them from the PDF when they are viewed.
- **Request timeouts: use the job API.** A cold scanned form takes about 90 s, longer than
  the 60 s many load balancers allow an idle request. `POST /api/jobs` takes the same form
  fields as `/api/extract` and returns `202` at once with a job id and a `status_url`;
  `GET /api/jobs/{id}` reports `queued` (with its position), `running`, `done` (with the full
  result) or `failed` (with the error). Bad input (not a PDF, an unknown profile) is refused
  when the job is submitted. The web app's Playground uses it, so a scan never rides on one
  long request. `/api/extract` stays for scripts and digital PDFs.

  ```sh
  curl -F file=@scan.pdf -F profile=hybrid-claude.yaml localhost:8000/api/jobs
  # {"id": "291cb9a1322a49f0", "status": "queued", "position": 0, "status_url": ".../api/jobs/291cb9a1322a49f0"}
  curl localhost:8000/api/jobs/291cb9a1322a49f0     # poll until status is done or failed
  ```

  `AGX_JOB_WORKERS` (default 2) jobs run at once and at most `AGX_JOB_QUEUE` (default 50)
  wait; past that, submitting returns `429` with `Retry-After`, so a burst is refused
  clearly instead of piling up. OCR inside running jobs is still limited by `ocr.workers`.
  Jobs live in the server's memory: they are lost on restart and not shared between server
  processes. Several servers behind a load balancer need a shared queue (Redis, a database
  table or a cloud queue) behind the same two endpoints; `server/jobs.py` is the one class to
  replace.
- **Scaling out.** Throughput scales with machines, not with concurrency on one machine:
  N machines like this one handle about N × 40 scanned forms an hour.
- **GPU.** RapidOCR runs on ONNX Runtime, which has CUDA and DirectML providers
  (`use_cuda` / `use_dml` in `ocr.rapidocr_options`). Not measured here (no GPU), but OCR
  is the whole cost, so that is where a GPU would pay off.
