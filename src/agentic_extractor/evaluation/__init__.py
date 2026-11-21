"""Golden-set evaluation: field-level scoring, quality gates and regression tracking."""

from agentic_extractor.evaluation.compare import CaseScore, FieldResult, Status, compare_documents
from agentic_extractor.evaluation.report import to_markdown, write_reports
from agentic_extractor.evaluation.runner import CaseResult, SuiteResult, load_baseline, run_suite
from agentic_extractor.evaluation.suite import Case, Suite, Thresholds

__all__ = [
    "Case",
    "CaseResult",
    "CaseScore",
    "FieldResult",
    "Status",
    "Suite",
    "SuiteResult",
    "Thresholds",
    "compare_documents",
    "load_baseline",
    "run_suite",
    "to_markdown",
    "write_reports",
]
