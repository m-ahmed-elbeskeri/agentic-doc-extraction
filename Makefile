# Developer shortcuts. Every target is a thin wrapper around `uv run ...` / `npm ...`,
# so the same commands work without make (see README).
.DEFAULT_GOAL := help
UV ?= uv

.PHONY: help install lint format typecheck test test-all eval baseline extract web serve dev-web baml docker docker-run check clean

help: ## list targets
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-12s %s\n", $$1, $$2}'

install: ## Python env (all extras + dev) and web deps
	$(UV) sync --all-extras
	cd web && npm ci

lint: ## ruff lint + format check
	$(UV) run ruff check src tests
	$(UV) run ruff format --check src tests

format: ## auto-format and fix
	$(UV) run ruff format src tests
	$(UV) run ruff check --fix src tests

typecheck: ## mypy --strict + tsc
	$(UV) run mypy
	cd web && npm run typecheck

test: ## fast tests (no full-scan OCR)
	$(UV) run pytest -m "not slow"

test-all: ## all tests incl. the 8-page OCR run
	$(UV) run pytest --cov

eval: ## offline golden-set eval with gates + regression check
	$(UV) run agx eval --strategy rules --baseline evals/baselines/rules.json

baseline: ## accept the current offline eval as the new regression baseline
	$(UV) run agx eval --strategy rules --update-baseline evals/baselines/rules.json

extract: ## produce the submission JSON + run report
	$(UV) run agx extract data/DataExtraction.pdf -o output/DataExtraction.json -r output/DataExtraction.report.json

web: ## build the React app into the Python package
	cd web && npm ci && npm run build

serve: ## web app + API on http://127.0.0.1:8000
	$(UV) run agx serve

dev-web: ## Vite dev server with hot reload (run `make serve` alongside)
	cd web && npm run dev

baml: ## regenerate the typed BAML client from baml_src/
	$(UV) run baml-cli generate

docker: ## build the image
	docker build -t agentic-extractor .

docker-run: ## run the web app from the image
	docker run --rm -p 8000:8000 -e ANTHROPIC_API_KEY agentic-extractor

check: lint typecheck test eval ## everything CI runs (minus docker)

clean: ## remove caches and build output
	rm -rf .cache evals/reports .mypy_cache .ruff_cache .pytest_cache htmlcov coverage.xml web/dist src/agentic_extractor/server/static
