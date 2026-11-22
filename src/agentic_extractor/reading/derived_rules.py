"""Derived fields: values the rules extractor computes by a named rule (``rule:`` in the
template) from evidence other than an answer box.

Rules are found by name in a registry. The generic ones below are registered here; a form
registers its own from its package with :func:`register_derived_rule` (a rule of the same name
replaces the earlier one).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from agentic_extractor.core.template import FieldSpec
from agentic_extractor.plugins import load_plugins

if TYPE_CHECKING:  # the state imports the forms, which may register rules here
    from agentic_extractor.core.state import DocumentState

# How sure a derived value is, where no recogniser gives a confidence.
ATTACHMENT_CONFIDENCE = 0.9  # the document's own pages show whether something is attached
DECLARATION_CONFIDENCE = 0.85  # inferred from the declaration wording and a signature


@dataclass(frozen=True, slots=True)
class Derived:
    """A derived value, how sure it is, and the note that says why."""

    value: object
    confidence: float
    note: str


# A rule reads the state (pages, other fields) and derives the field, or None: nothing to say.
DerivedRule = Callable[[FieldSpec, "DocumentState"], Derived | None]

_RULES: dict[str, DerivedRule] = {}


def register_derived_rule(name: str, rule: DerivedRule) -> None:
    """Make ``rule`` the one a template field with ``rule: <name>`` is derived by."""
    _RULES[name] = rule


def derived_rule(name: str) -> DerivedRule | None:
    """The rule registered as ``name`` (the forms and plug-ins registered first), or None."""
    _load_registrars()
    return _RULES.get(name)


def derived_rules() -> list[str]:
    """Every registered rule's name."""
    _load_registrars()
    return sorted(_RULES)


def _load_registrars() -> None:
    """Plug-ins register their rules when loaded. (A form registers its own when the forms
    package is imported, which ``forms.load_template`` has done before it checks rule names.)"""
    load_plugins()


def attachment_present(spec: FieldSpec, state: DocumentState) -> Derived:
    """Whether a non-form page mentions what the field asks about (rule_args.keywords)."""
    keywords = [str(k) for k in spec.rule_args.get("keywords", [])]
    extra_pages = [p for p in state.pages if p.number not in state.form_pages]
    hit = any(any(k in ln.squashed for k in keywords) for p in extra_pages for ln in p.lines)
    about = str(spec.rule_args.get("about", "what the field asks about"))
    note = f"{len(extra_pages)} non-form page(s) attached" + (
        f", one mentions {about}" if hit else ""
    )
    return Derived(hit, ATTACHMENT_CONFIDENCE, note)


def declaration_completed(spec: FieldSpec, state: DocumentState) -> Derived | None:
    """The declaration's wording is present and a signature block is filled in."""
    evidence = [str(k) for k in spec.rule_args.get("evidence", [])]
    text = " ".join(ln.squashed for ln in state.all_lines())
    if not any(k in text for k in evidence):
        return None
    # The signature blocks whose completion shows the declaration was signed.
    blocks = [str(b) for b in spec.rule_args.get("signature_blocks", [])]
    completed = any(
        state.value(f"{block}.{part}") for block in blocks for part in ("name", "date", "signature")
    )
    which = "a signature block was completed" if completed else "no signature block was"
    note = f"inferred: declaration wording present and {which}"
    return Derived(completed, DECLARATION_CONFIDENCE, note)


register_derived_rule("attachment_present", attachment_present)
register_derived_rule("declaration_completed", declaration_completed)
