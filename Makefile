# Developer shortcuts. Every target is a thin wrapper around `uv run ...` / `npm ...`,
# so the same commands work without make (see README).
.DEFAULT_GOAL := help
UV ?= uv

.PHONY: help install lint lint-py format typecheck typecheck-py test test-py test-unit test-all eval eval-gates baseline extract keep-ocr web serve dev-web baml docker docker-run check check-py clean

help: ## list targets
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-12s %s\n", $$1, $$2}'

install: ## Python env (all extras + dev) and web deps
	$(UV) sync --all-extras
	cd web && npm ci

lint: lint-py ## ruff, ESLint + Stylelint, and both format checks (as CI)
	cd web && npm run lint && npm run format:check

lint-py: ## ruff and its format check
	$(UV) run ruff check src tests scripts
	$(UV) run ruff format --check src tests scripts

format: ## auto-format and fix
	$(UV) run ruff format src tests scripts
	$(UV) run ruff check --fix src tests scripts

typecheck: typecheck-py ## mypy --strict + tsc
	cd web && npm run typecheck

typecheck-py: ## mypy --strict
	$(UV) run mypy

# The fast tests across up to 4 processes (pytest-xdist): about 89 s here, against 107-143 s
# in one; more workers measured slower, each importing the stack again. PARALLEL= runs one.
PARALLEL ?= -n auto --maxprocesses 4
test: test-py ## fast tests (no full-scan OCR) + web unit tests (with the coverage floor)
	cd web && npm run coverage

test-py: ## the fast Python tests (no full-scan OCR)
	$(UV) run pytest -m "not slow" $(PARALLEL)

test-unit: ## unit tests only (tests/unit, about 20 s): a quick check while editing
	$(UV) run pytest tests/unit -m "not slow" $(PARALLEL)

test-all: ## all tests incl. the 8-page OCR run
	$(UV) run pytest -m "" --cov

eval: ## offline golden-set eval with gates + regression check
	$(UV) run agx eval --strategy rules --baseline evals/baselines/rules.json

CHECK_DIR ?= evals/reports/check
eval-gates: ## every gate CI and a release hold (CI: CHECK_DIR=eval-report); output/ up to date
	$(UV) run agx eval --strategy rules --baseline evals/baselines/rules.json --out-dir $(CHECK_DIR)/rules
	$(UV) run agx eval -c configs/offline-crosscheck.yaml --out-dir $(CHECK_DIR)/cross-check
	$(UV) run agx eval -c configs/handoff-cascade.yaml --out-dir $(CHECK_DIR)/cascade
	$(UV) run agx eval --suite evals/heldout.yaml --strategy rules --baseline evals/baselines/heldout-rules.json --out-dir $(CHECK_DIR)/heldout
	$(UV) run agx eval --suite evals/heldout.yaml -c configs/offline-crosscheck.yaml --out-dir $(CHECK_DIR)/heldout-cross-check
	$(UV) run agx extract data/DataExtraction.pdf -s rules -o $(CHECK_DIR)/DataExtraction.json -r $(CHECK_DIR)/DataExtraction.report.json
	$(UV) run python scripts/check_output.py $(CHECK_DIR)/DataExtraction.json $(CHECK_DIR)/DataExtraction.report.json
	$(UV) run agx extract data/DataExtraction.pdf -c configs/handoff-cascade.yaml -o $(CHECK_DIR)/cascade.json -r $(CHECK_DIR)/cascade.report.json
	$(UV) run python scripts/check_output.py $(CHECK_DIR)/cascade.json $(CHECK_DIR)/cascade.report.json DataExtraction.cascade
	$(UV) run python scripts/check_output.py --recorded DataExtraction.live
	$(UV) run agx handoff -c configs/handoff-cascade.yaml --check

baseline: ## accept the current offline evals (scan, held-out) as the field-level baselines
	$(UV) run agx eval --strategy rules --update-baseline evals/baselines/rules.json
	$(UV) run agx eval --suite evals/heldout.yaml --strategy rules --update-baseline evals/baselines/heldout-rules.json

# Into a new folder, swapped in only once both runs finish: a failed run leaves evals/ocr as it was.
OCR_NEW := evals/.ocr-new
OCR_KEEP := --set ocr.cache_dir=$(OCR_NEW) --set "ocr.kept_results=[]" --out-dir $(CHECK_DIR)/keep-ocr
keep-ocr: ## OCR the bundled scans again into evals/ocr, the results every platform reads
	rm -rf $(OCR_NEW)
	$(UV) run agx eval -c configs/offline-crosscheck.yaml $(OCR_KEEP)
	$(UV) run agx eval --suite evals/heldout.yaml -c configs/offline-crosscheck.yaml $(OCR_KEEP)
	rm -rf evals/ocr
	mv $(OCR_NEW) evals/ocr

extract: ## the deliverables: offline (the default) and the cascade, from the kept answers
	$(UV) run agx extract data/DataExtraction.pdf -o output/DataExtraction.json -r output/DataExtraction.report.json
	$(UV) run agx extract data/DataExtraction.pdf -c configs/handoff-cascade.yaml -o output/DataExtraction.cascade.json -r output/DataExtraction.cascade.report.json

web: ## build the React app into the Python package
	cd web && npm ci && npm run build

serve: ## web app + API on http://127.0.0.1:8000
	$(UV) run agx serve

dev-web: ## Vite dev server with hot reload (run `make serve` alongside)
	cd web && npm run dev

baml: ## regenerate the typed BAML client from baml_src/
	$(UV) run python scripts/baml_generate.py

docker: ## build the image
	docker build -t agentic-extractor .

docker-run: ## run the web app from the image (on this machine only: 127.0.0.1:8000)
	docker run --rm -p 127.0.0.1:8000:8000 -e AGX_INSECURE=1 -e ANTHROPIC_API_KEY -e AGX_API_TOKEN agentic-extractor

check: lint typecheck test eval-gates ## what CI runs, except docker, the slow OCR test and the browser e2e

check-py: lint-py typecheck-py test-py eval-gates ## the Python side only (no Node)

clean: ## remove caches and build output (not the reference runs committed in evals/reports)
	rm -rf .cache evals/reports/latest evals/reports/check evals/reports/app-* .mypy_cache .ruff_cache .pytest_cache htmlcov coverage.xml web/dist src/agentic_extractor/server/static
