"""Request bodies of the JSON API.

Each refuses a field it does not have (422 naming it): a misspelt field ignored would leave
its setting at the default without a word (an eval of the default dataset, say).
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from agentic_extractor.config import MAX_EVAL_REPEATS


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ValidateBody(_Body):
    document: dict[str, Any]
    dataset_file: str | None = None  # check against this dataset's form; None: the default


class EvalBody(_Body):
    dataset_file: str | None = None  # from /api/datasets; None: the default ($AGX_SUITE)
    strategy: str | None = None  # None: whatever the profile says
    cases: list[str] = []
    profile: str | None = None
    model: str | None = None
    overrides: dict[str, Any] = {}  # dotted keys, e.g. {"pipeline.max_review_rounds": 2}
    label: str | None = None
    # Each case this many times, every repeat a fresh model call (agx eval --repeat).
    repeats: int = Field(1, ge=1, le=MAX_EVAL_REPEATS)


class EnvBody(_Body):
    value: str | None = None  # None unsets
    persist: bool = False

    @field_validator("value")
    @classmethod
    def _one_line(cls, value: str | None) -> str | None:
        # A line break would let a value write extra variables into .env.
        if value is not None and any(ch in value for ch in "\r\n\0"):
            raise ValueError("a value must be a single line")
        return value


class DatasetMeta(_Body):
    """A dataset to create or the new state of one being edited."""

    file: str | None = None  # create only: "my-set" or "my-set.yaml"; from the name if omitted
    name: str
    description: str = ""
    critical_fields: list[str] | None = None  # None on create: the default dataset's
    cases: list[str] = []  # case ids from GET /api/datasets/cases


class DatasetBody(_Body):
    """A golden label to save (PUT /api/dataset/{id}) or a new case from a run (POST)."""

    document: dict[str, Any]
    dataset_file: str | None = None  # the dataset the case is in (or added to); None: default
    case_id: str | None = None
    description: str = ""
    run_id: str | None = None
