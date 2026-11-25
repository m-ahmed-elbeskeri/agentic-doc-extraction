# Configuration, providers and tracing

## Settings and their layers

All settings live in typed models ([`config.py`](../src/agentic_extractor/config.py); loaded and layered by [`loading.py`](../src/agentic_extractor/loading.py)),
layered from lowest to highest precedence:

1. built-in defaults;
2. a YAML file passed with `--config` (or the `AGX_CONFIG` env var, which `agx serve` reads
   relative to the project root, like its other folder settings);
3. environment variables of the form `AGX__SECTION__KEY`;
4. `--set section.key=value` on the command line (a value keeps its type: `0123` stays text).

[`configs/default.yaml`](../configs/default.yaml) documents every key, and a test keeps it in
sync with the code.

```sh
uv run agx extract data/DataExtraction.pdf --config configs/hybrid-claude.yaml
uv run agx extract data/DataExtraction.pdf --set vlm.effort=max --set ocr.dpi=300
AGX__VLM__MODEL=claude-sonnet-5-5 uv run agx eval --strategy vlm
uv run agx config                          # print the effective configuration
```

The `marks:` section holds the pixel thresholds for tick boxes, strike-throughs and
signatures. Relative folders (the caches, `vlm.handoff_dir`, `vlm.handoff_answers`) are the
project's, whether the CLI or the server reads them, and both load the project's `.env`
without overriding variables already set. Names a profile gives (`vlm.provider`,
`ocr.engine`, the `validation` keys, a template's `rule:`) are checked against the registries
once the settings are loaded, before anything runs.

**The project folder.** `agx` reads its profiles (`configs/`), datasets and gates (`evals/`),
the kept OCR results and hand-off answers, and the sample PDFs (`data/`) from a project
folder, not from the installed package: only the code, the packaged form templates and the
built web app are installed. The project folder is `AGX_PROJECT_ROOT` if set, else the current
folder if it has `evals/suite.yaml`, else the source checkout the package runs from (an
editable `uv sync` or `pip install -e .`). So after a plain `pip install` of the package (a
wheel, not editable), run `agx` from a checkout of this repository or set
`AGX_PROJECT_ROOT=/path/to/checkout`; otherwise `agx eval` finds no suite, `agx serve` lists
no profiles, and only the built-in defaults apply. The Docker image copies the folders in and
sets `AGX_PROJECT_ROOT=/app`.

**Review rounds** (`pipeline.max_review_rounds`): each round asks about the fields still in
doubt that no model has answered yet. A field answered in one round is not asked again in a
later one, even if a re-check flags it again: its answer stands, and a doubt that remains goes
to a person (`core/review_ledger.py`).

Environment variables the CLI and server read. The server takes them once, when it starts
(after the project's `.env`), into its own store (`server/env_store.py`); the Settings page changes
them for the running server, and in `.env` when asked to save. Provider keys it sets are also
passed to the process environment, where the model SDKs read them.

| Variable | What it sets |
|---|---|
| `AGX_DATA_DIR`, `AGX_CONFIGS_DIR`, `AGX_REPORTS_DIR`, `AGX_PROJECT_ROOT` | the folders: dataset PDFs, profiles, saved runs, the project (also on the Settings page) |
| `AGX_SUITE` | the default dataset (suite file), for `agx eval` and the server; otherwise the project's `evals/suite.yaml`, wherever you run from |
| `AGX_CONFIG` | the default profile (`agx serve -c` sets it) |
| `AGX_MAX_UPLOAD_MB`, `AGX_MAX_PAGES`, `AGX_MAX_IMAGE_MB` | the largest upload (50 MB), the most pages a document may have (50) and the page images a run may hold (2048 MB: pages x `ocr.dpi`); larger ones get 413. Read once at start-up |
| `AGX_UPLOAD_KEEP_DAYS` | how long uploads are kept (7 days) |
| `AGX_PAGE_CACHE_MB` | rendered page images the web app keeps in memory (64 MB) |
| `AGX_PAGE_RENDERS` | page images rendered at once (4); more wait up to 30 s, then get 503 with a Retry-After |
| `AGX_SESSION_HOURS`, `AGX_COOKIE_SECURE` | how long a session cookie lasts (12 h); `1` marks it Secure behind a TLS proxy |
| `AGX_INSECURE` | `1`: `agx serve --host 0.0.0.0` starts without a token (the container's loopback-only setups set it) |
| `AGX_JOB_WORKERS`, `AGX_JOB_QUEUE` | jobs run at once (2), and how many may wait |
| `AGX_JOBS_KEEP` | finished jobs kept, and as many Playground runs (200): a job's result never outlives its run's pages |
| `AGX_JOBS_KEEP_MB` | the finished jobs' results kept in memory, as JSON (256 MB); past it the oldest are forgotten first (an eval's run folder keeps its results on disk) |
| `AGX_REPORTS_KEEP` | the eval runs the web app keeps in the reports folder (100); older ones are deleted after a run |
| `AGX_API_TOKEN`, `AGX_ALLOWED_HOSTS`, `AGX_ENV_EDIT` | the API token, host names the server answers besides localhost, whether Settings may edit ([DEPLOYMENT](DEPLOYMENT.md#authentication)) |
| `AGX_ALLOW_EXTERNAL_PATHS` | `1`: Settings may set folders outside the project (set where the server starts) |

## Profiles

Each profile in [`configs/`](../configs/) is a named pipeline with a `profile:` block (name,
description, and optionally the eval `gate` it is held to and its `order`: the profiles that
give one are listed first in their strategy's group, lowest first), which the web app lists:

| Group | Profiles |
|---|---|
| Offline | `offline`, `offline-crosscheck` (second OCR read; no silent errors), `offline-300dpi` |
| With a vision model | `hybrid-claude`, `hybrid-cascade-opus` (cross-check, Haiku reviews, Opus re-reads its unsure answers: the most accurate measured), `hybrid-cascade` (the same with Sonnet: half the cost), `vlm-claude` |
| Experimental (fake clients only) | `baml-claude`, `litellm-openai`, `litellm-gemini`, `litellm-ollama`, `baml-ollama` |
| With tracing | `tracing-phoenix`, `tracing-langfuse`, `tracing-langsmith` |
| Hand-off (no API) | `handoff-vlm`, `handoff-hybrid`, `handoff-cascade`: answers are read from `vlm.handoff_answers` (`evals/handoff/`, the published ones, never written) and then `vlm.handoff_dir`; new requests go to `vlm.handoff_dir` (`.agx_handoff/`, git-ignored), and `agx handoff --keep` moves answered ones into the kept answers |

## What a run costs

Each model is priced at its list price from [`vlm/prices.py`](../src/agentic_extractor/vlm/prices.py)
(Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10, Haiku 5.5 $0.10 / $0.50 per million input / output
tokens), so `--set vlm.model=...` or the web app's Model control changes the price with the
model, and the escalation model is priced as itself. `vlm.price_input_per_mtok` and
`vlm.price_output_per_mtok` (and the `escalate_` pair) override the table: the local Ollama
profiles set `0`. A model in neither is reported as "unpriced", never at another model's price.
Hand-off runs estimate tokens from what was sent and returned and have no thinking tokens, so
their costs are lower bounds: the one live cascade run cost 2.9 times its estimate.

## The form

Everything about the form is one package,
[`forms/aj_bell_bare_trust/`](../src/agentic_extractor/forms/aj_bell_bare_trust/). Its layout
is configuration: `template.yaml` declares sections, labels, answer zones, tick boxes, each
field's kind and the derived rules (`pipeline.template: aj_bell_bare_trust` finds it by id, or
give a path to another YAML file). Beside it are the JSON Schema, the Pydantic model, the
business rules, the form's own issue codes, the names of its typed BAML functions, and its
validation settings (`trustee_min_age`, `beneficiary_max_age`, `strict_nino_prefix`). Each
form's settings live under its template id, `validation.aj_bell_bare_trust.trustee_min_age`
(`--set validation.aj_bell_bare_trust.trustee_min_age=21`), so two forms may use one name.
The normaliser's defaults (UK
country aliases, common email providers' domains) are still generic settings under
`normalization:`; a profile adds a form's own domains with `normalization.extra_email_domains`
(the hand-off profiles add the test form's `example.com`, which their kept answers' questions
show). Making them per form needs the agents to read a per-document merge of the two, which is
not done.

### Validation layers

The output is checked three ways:

* **JSON Schema**
  ([`output.schema.json`](../src/agentic_extractor/forms/aj_bell_bare_trust/output.schema.json)):
  the contract, i.e. `JSONSchema.txt` with its syntax errors repaired (see
  [DESIGN](DESIGN.md#schema-normalisation)).
* **Pydantic** ([`model.py`](../src/agentic_extractor/forms/aj_bell_bare_trust/model.py)): the
  typed domain model, which adds formats the contract leaves implicit (ISO dates, `NN-NN-NN`
  sort codes, 8-digit account numbers).
* **Business rules** ([`rules.py`](../src/agentic_extractor/forms/aj_bell_bare_trust/rules.py)):
  one function each, such as a trustee under 18 or a bank account not in a trustee's name.

Unit tests keep the Pydantic model, the JSON Schema and the BAML types structurally identical.

## VLM providers

| `vlm.provider` | Use |
|---|---|
| `anthropic` (default) | Claude through the official SDK, with native structured outputs, adaptive thinking, configurable effort, and server-side refusal fallback |
| `litellm` (experimental) | Any other provider through one model string: `gpt-4.1`, `gemini/gemini-2.5-pro`, `ollama/qwen2.5vl:7b`, Bedrock, Azure, vLLM |
| `baml` (experimental) | Typed BAML functions ([`baml_src/`](../baml_src/)). For models without native strict JSON output (local Ollama models, for example), BAML's schema-aligned parsing guarantees typed output |
| `handoff` | No API. Each request is written to `vlm.handoff_dir/<key>/` (`request.json` plus PNGs) and the run continues without it until someone writes `answer.json` beside it. `agx handoff` lists what is waiting (`--check` exits 1 if anything is) |

Responses are cached on disk by request fingerprint, so re-running an eval never pays twice.

**Kept answers no question asks any more.** A run records each kept answer it reads in
`vlm.handoff_dir/answers-used.txt`. To find the kept answers nothing uses (left behind when a
prompt or threshold changed what is asked), clear the record, run every hand-off eval, then
list the rest:

```sh
uv run agx handoff -c configs/handoff-cascade.yaml --forget-used
# run the hand-off evals (each profile, each model the published figures use)
uv run agx handoff -c configs/handoff-cascade.yaml --unused      # add --check to exit 1
```

They are listed, never deleted: remove them by hand once you are sure.

**What each Claude model accepts.** The Anthropic adapter sends the server-side refusal
fallback (`vlm.refusal_fallbacks`, `fallbacks: "default"`) only to models that have it:
Claude Fable 5.x, Opus 5.5, Opus 5 and Sonnet 5.5, not Haiku 5.5 (it has no server-side
fallback) or a model it does not know. `vlm.thinking: null` and `vlm.effort: null` send
nothing, so the model's defaults apply: adaptive thinking, at effort `medium` on Opus 5.5 and
Haiku 5.5 and `high` on the others. The table is
[`vlm/models.py`](../src/agentic_extractor/vlm/models.py); add a model there when a profile
starts using it.

**Settings of a plug-in provider or engine.** `vlm.options` and `ocr.options` are free-form
mappings for a provider registered with `vlm.register_provider` or an engine registered with
`ocr_engines.register`: its factory is given the whole `VlmConfig` / `OcrConfig` and reads its
own keys from `options` (`--set vlm.options.region=eu`, read as YAML scalars), so a plug-in
needs no change to `config.py`. The bundled providers and engines keep their own keys as they
are (`baml_provider`, `litellm_options`, `handoff_dir`, `rapidocr_options`, `tesseract_lang`).
`ocr.options` is part of the engine's identity, so engines built with different options are
not shared; what the OCR and response caches key on is the plug-in's `cache_identity()`.

**`strategy: auto` and credentials.** `auto` picks `hybrid` only when the provider sees an
explicit key (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, or the variable `vlm.api_key_env`
names); an OAuth profile folder (`~/.config/anthropic`) alone is not enough, though a profile
that names the provider still uses it. If the model then refuses the request (a stale key, no
access to the model), the run ends as a rules run: the offline result stands, the flagged
fields keep their flags, and a `VLM_REVIEW_FAILED` warning says why nothing was reviewed. A
profile that asks for `hybrid` by name stops with the error instead. Every command reads the
project's `.env`, so a key kept there makes `auto` a paid run: `agx extract` and `agx eval`
then print one line on stderr naming the provider and model (`notice: strategy auto found
credentials, so this is a paid run: ...`); `--strategy rules` keeps the run offline.

**LiteLLM and BAML are experimental.** Their providers and profiles (`litellm-*.yaml`,
`baml-*.yaml`) were tested only against fake clients, never against a live provider, so no
measured figure comes from them. The Anthropic provider is the one run live (README, Models
and routes compared).

## Tracing

Every run can be exported as an OpenTelemetry trace
([`tracing.py`](../src/agentic_extractor/tracing.py)):

* one root span per extraction, holding the file, strategy, cost and review load;
* one span per agent, holding candidates and issues added, with the agent messages as events;
* one span per model call (`gen_ai.*` token usage, model, and whether it came from the cache);
* in an eval, a root span per case that also carries the scores.

Spans use OTLP/HTTP, so one exporter serves any backend. Each run links to its trace from the
app and from the run report. Tracing is set per run, not per process: in one server, a run
traced to Phoenix, one traced to Langfuse and one with tracing off each go where they asked.
Header values such as `${LANGFUSE_AUTH}` are read from the environment when a run starts, so a
key set from the Settings page takes effect on the next run.

| Backend | How |
|---|---|
| Arize Phoenix (open source, local) | `docker compose --profile tracing up`, then the "Tracing to Phoenix" profile. UI on http://localhost:6006 |
| Langfuse (open source, self-hosted or cloud) | `configs/tracing-langfuse.yaml`, with `LANGFUSE_AUTH` set |
| LangSmith | `configs/tracing-langsmith.yaml`, with `LANGSMITH_API_KEY` set |

Extracted values are personal data, so spans hold paths, counts, timings and token usage but
not field values unless `tracing.capture_content: true`. The tracing SDK is the optional
`tracing` extra; without it every span is a no-op. Spans are sent in batches; at the end of a
run the server waits at most `tracing.flush_timeout_s` (2 s) for them, so a collector that is
down never holds a run up. The span structure is tested with an
in-memory exporter. I have not sent traces to a live Phoenix, Langfuse or LangSmith instance
from this environment.

## The server's settings page

Keys and folders can be edited only from the machine running the server
(`AGX_ENV_EDIT=1` or `0` decides outright; deployments behind a reverse proxy must set `0`),
and only names on a fixed list. A folder that must already exist (the dataset, suite file and
configs) is refused if it does not, and a change applies to the next request.
