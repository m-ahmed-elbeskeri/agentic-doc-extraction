# Deployment and capacity

Measured on the development machine: 8 physical cores (16 logical), 7 GB RAM, Windows,
CPU only. Reproduce with `uv run python scripts/bench.py --pdf data/DataExtraction.pdf
--levels 1 2 4` (each level runs in a fresh process with the OCR cache and the kept results of
`evals/ocr/` off, so every document is a cold extraction; the figures below were measured
before kept results existed, so they are cold too).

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
   as concurrency grows. The count is one per process (`ocr_engines/budget.py`), shared by
   page OCR and the cross-check's re-reads, and by every profile: two profiles with different
   `ocr.workers` share one count rather than getting a budget each.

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

- **Python 3.11 or 3.12.** `requires-python` stops at 3.13 because the pinned OCR engine,
  `rapidocr-onnxruntime` 1.4.4, ships no wheels for 3.13; the Docker image uses 3.12.
- **Disk: the caches grow, the eval runs do not.** `.cache/ocr` (a few KB a page or crop) and
  `.cache/vlm` (one model answer per distinct request) keep every document ever read and are
  never pruned: they are what makes a repeat free. Delete them to forget documents or reclaim
  space (they refill on the next run). The hand-off folder (`.agx_handoff`) holds each
  question until its answer is kept (`agx handoff --keep`). The eval runs the web app saves
  in `evals/reports/` are pruned after each run to the newest `AGX_REPORTS_KEEP` (default
  100); runs saved by `agx eval` and the baselines are never deleted.
- **Docker Compose keeps your work on the host.** The app's datasets, golden labels, saved
  runs and the PDFs of cases saved from the Playground are in `./evals` and `./data`, mounted
  into the container. It runs as uid 1000: on Linux those folders must be writable by it
  (`sudo chown -R 1000 evals data output`); Docker Desktop maps ownership itself.
- **The Anthropic SDK is a core dependency, not an extra.** It is imported only when a Claude
  model is called, so offline and hand-off runs never load it, but it stays installed by
  default: every model profile shipped here and `--strategy auto` use Claude, and making it an
  extra would turn "set a key" into "reinstall with `[anthropic]`" for the common case.
- **One OCR budget per machine.** Run one server process per machine (or per container with
  dedicated cores) and set `AGX__OCR__WORKERS` and `AGX__OCR__THREADS_PER_WORKER` so that
  workers × threads equals the physical cores it may use. In a container, set them
  explicitly: the core count the process sees is the host's, not the container's CPU limit.
- **Memory.** Plan about 1.3 GB per server process under load, plus page images for any
  documents in flight (about 12 MB a page at 200 dpi). The web app renders the page images
  it shows from the PDF and keeps the most recently shown within `AGX_PAGE_CACHE_MB`
  (default 64 MB).
- **Request timeouts: use the job API.** A cold scanned form takes about 90 s, longer than
  the 60 s many load balancers allow an idle request. `POST /api/jobs` takes the same form
  fields as `/api/extract` and returns `202` at once with a job id and a `status_url`;
  `GET /api/jobs/{id}` reports `queued` (with its position), `running`, `done` (with the full
  result) or `failed` (with the error). Bad input (not a PDF, an unknown profile) is refused
  when the job is submitted. The web app's Playground uses it, so a scan never rides on one
  long request. `/api/extract` stays for scripts and digital PDFs: it waits for its job and
  answers `409` if the job is cancelled (`DELETE /api/jobs/{id}`) and `503` if the server
  shuts down first.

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
- **The Settings page behind a proxy: set `AGX_ENV_EDIT=0`.** The page can change API keys
  and folders, which only a client on the server's own machine may do. That is judged by the
  connection's address, so behind a reverse proxy on the same host (nginx, Caddy, a sidecar)
  every request looks local. Set `AGX_ENV_EDIT=0` there (or `1` to allow it outright);
  forwarded headers are not trusted, since any client can send them. The folders it sets
  must be inside the project folder unless the server was started with
  `AGX_ALLOW_EXTERNAL_PATHS=1` (the app cannot set that switch itself).
- **A machine with several users: set `AGX_API_TOKEN`.** "Local" means any process on the
  machine, not only you: on a shared host (a jump box, a lab machine, a container host with
  other tenants) every user who can reach `127.0.0.1:8000` can run extractions, read results
  and change the Settings page's keys and folders. Set `AGX_API_TOKEN` there
  ([Authentication](#authentication)); there is no default token.
- **Uploads and memory.** A request whose `Content-Length` is over `AGX_MAX_UPLOAD_MB`
  (default 50, plus 1 MB for the form fields) is refused with `413` before its body is read;
  a body sent without a length (chunked) is read and then refused. Put the same limit on a
  reverse proxy in front (`client_max_body_size 51m` in nginx). A PDF of more than
  `AGX_MAX_PAGES` pages (default 50) gets `413`, and so does a run whose page images would
  take more than `AGX_MAX_IMAGE_MB` (default 2048): the OCR agent keeps every page at
  `ocr.dpi` for the run (about 11 MB a page at 200 dpi). The app's controls are checked on the
  server too (`ocr.dpi` 100-400, review rounds 0-5, ...). These limits, `AGX_UPLOAD_KEEP_DAYS`,
  `AGX_JOB_WORKERS` and `AGX_JOB_QUEUE` are read once at start-up: a bad value stops the
  server with a message naming it (`server/limits.py`). Uploads are kept in `.cache/uploads`
  (always as `.pdf`) for `AGX_UPLOAD_KEEP_DAYS` (default 7) so their pages can be shown
  again, then deleted on a later upload; the page images of a run whose upload is gone
  answer `410`.
- **Scaling out.** Throughput scales with machines, not with concurrency on one machine:
  N machines like this one handle about N × 40 scanned forms an hour.
- **GPU.** RapidOCR runs on ONNX Runtime, which has CUDA and DirectML providers
  (`use_cuda` / `use_dml` in `ocr.rapidocr_options`). Not measured here (no GPU), but OCR
  is the whole cost, so that is where a GPU would pay off.

## Authentication

Out of the box the API has no authentication, so it listens on this machine only:
`agx serve` binds `127.0.0.1`, and `docker compose up`, `make docker-run` and the CI smoke
test publish the container's port on the host's loopback (`-p 127.0.0.1:8000:8000`). Inside
the container the server must bind `0.0.0.0` for the port mapping to reach it, and
`agx serve --host <anything but loopback>` refuses to start without `AGX_API_TOKEN`. So the
image does not start unless given a token or `AGX_INSECURE=1`, which those three set beside
their loopback mapping: a plain `docker run -p 8000:8000 agentic-extractor` stops with a
message instead of putting an open API on the network. Outside a container, `--insecure` does
the same as `AGX_INSECURE=1`.

The host and cross-site guards below are no substitute for a token: the host check reads only
the `Host` header, which any non-browser client sets as it likes, and a request with no
`Origin` header (curl, a script) passes the cross-site check. Anything that can reach the port
from another machine can therefore call the API unless a token is set. Before letting anyone
else reach it (another `--host`, a different port mapping, a reverse proxy), set one:

- **`AGX_API_TOKEN`** (in the environment, the project's `.env`, or the shell running
  `docker compose`, which passes it through). When it is set, every `/api` request needs it,
  reads as well as writes: jobs and their results, runs, case reports, page images, datasets
  and the Settings listing all hold personal data, and `/api/meta` names the sample PDFs and
  the server's folders. `/api/meta` and the API's docs (`/api/docs`, `/api/openapi.json`)
  need it too: only `POST`/`DELETE /api/session`, `GET /api/health` (which says nothing but
  `{"status": "ok"}`, for the container's health check) and the web app's own files are open. Unset
  or empty, nothing is checked.
- **Two ways to send it.** `Authorization: Bearer <token>` on any request, or the
  `agx_session` cookie. `POST /api/session` with the bearer header sets the cookie
  (HttpOnly, SameSite=Strict, Path=/api); `DELETE /api/session` clears it and needs no
  token. The cookie exists for page images, which the browser loads with `<img src>` and so
  cannot send a header. It holds the time it was issued and an HMAC of that time under the
  token, not the token, so it opens the API but never reveals the token. It expires after
  `AGX_SESSION_HOURS` (default 12, also its Max-Age) and stops working when the token
  changes. Both are compared in constant time.
- **Secure cookies behind a proxy.** The cookie is marked Secure when the request came over
  HTTPS. Behind a proxy that ends TLS the server sees plain HTTP, so set
  `AGX_COOKIE_SECURE=1` there (`0` never marks it). Forwarded headers are not trusted.
- **Refused requests** get `401` (with `WWW-Authenticate: Bearer`) and a `detail` saying
  whether the token was missing or wrong, before anything is run, written or read.
- **Rate-limit `POST /api/session` at the proxy.** The server does not limit how often a
  token may be tried: on any address other people can reach, limit that route (and the
  `401`s of the others) at the reverse proxy, for example a few requests a minute per client
  address (nginx `limit_req`, Caddy's `rate_limit`, a cloud load balancer's rules). A long
  random token (`openssl rand -hex 32`) makes guessing hopeless anyway; the limit keeps the
  attempts out of the log.
- **The web app's contract.** On any `401` (the first is usually `/api/meta`, as the app
  starts) it asks the user for the token, calls
  `POST /api/session` with `Authorization: Bearer <token>`, and retries the request. It
  keeps the token in the browser session and goes on sending the bearer header on its own
  fetches; the cookie covers the images.
- **The Settings page** shows whether the token is set, never any part of it, and cannot
  change it (`GET /api/env` lists it with `editable: false`): set it where the server starts.
- **The token is not TLS.** It travels in clear over plain HTTP; serve the app behind HTTPS
  (a reverse proxy) wherever the network between browser and server is not trusted.

```sh
curl -H "Authorization: Bearer $AGX_API_TOKEN" -F file=@scan.pdf localhost:8000/api/jobs
curl -H "Authorization: Bearer $AGX_API_TOKEN" localhost:8000/api/jobs/291cb9a1322a49f0
```

### Host names and cross-site requests

Two guards hold with or without a token (`server/guards.py`):

- **Only this machine's names are answered.** A request whose `Host` is not `127.0.0.1`,
  `localhost` or `[::1]` gets `400`, so a web page cannot reach the server through a name it
  controls that resolves here (DNS rebinding). The Docker image works as it is: the published
  port is reached as `localhost:8000` (or `127.0.0.1:8000`, as its health check does). Behind a
  reverse proxy or on a real host name, list the names in **`AGX_ALLOWED_HOSTS`** (comma
  separated; `*.example.com` matches subdomains; `*` turns the check off).
- **No cross-site writes.** A browser sends a form POST to any site without asking first, so
  any page the user opens could otherwise queue paid extractions (`POST /api/jobs` is a
  multipart form). A request other than a GET, HEAD or OPTIONS is refused with `403` when the
  browser marks it `Sec-Fetch-Site: cross-site`, or when its `Origin` is not the server's own
  (the `Host` it was sent to). With `AGX_ALLOWED_HOSTS` set, a write marked `same-site` is
  refused too: under a real domain that is any other page of it (`blog.example.com` for
  `extract.example.com`), so only `same-origin` and `none` pass. Scripts and curl send neither
  header and are not affected. A
  reverse proxy must pass the original `Host` on (`proxy_set_header Host $host` in nginx), or
  the app's own writes look cross-site.
- **Never framed, never sniffed.** Every response, the refusals above and the web app's own
  files included, carries `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors
  'none'` and `X-Content-Type-Options: nosniff` (`SecurityHeaders`), so no other page can show
  the app in a frame to trick a click on the Settings page or a delete button.
- **The API docs load Swagger UI from a CDN.** `/api/docs` is FastAPI's page, which fetches
  Swagger UI's script and stylesheet from jsDelivr; the OpenAPI schema itself
  (`/api/openapi.json`) is served by the app, behind the token. Bundling Swagger UI (about
  1.5 MB) would add a vendored dependency for a developer page, so it is not done: on a machine
  with no internet access, read `/api/openapi.json` directly, or point any OpenAPI viewer at it.

### Settings saved under Docker Compose

`docker compose up` mounts `./evals` and `./data`, not the project's `.env`. A value the
Settings page saves "in .env" is written to `/app/.env` inside the container, which is lost
when the container is recreated (`docker compose up --build`, `docker compose down`). Keep
lasting values in the shell environment or a `.env` beside `docker-compose.yml` that Compose
reads (its `${VAR}` entries above), not on the Settings page.
