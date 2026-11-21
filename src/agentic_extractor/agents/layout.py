"""Layout agent: routes every page region to a form section using printed anchors."""

from __future__ import annotations

from agentic_extractor.agents.base import Agent
from agentic_extractor.core.records import IssueCode, Severity
from agentic_extractor.core.state import DocumentState


class LayoutAgent(Agent):
    name = "layout"
    role = "Finds each form section on the pages, and pages that are not the form"

    def run(self, state: DocumentState) -> None:
        template = state.template
        order = {s.key: i for i, s in enumerate(template.sections)}
        current: str | None = None
        found: list[str] = []
        routing: dict[int, list[str]] = {}

        for page in state.pages:
            if template.footer is None or any(
                template.footer.matches(ln.squashed) for ln in page.lines
            ):
                state.form_pages.add(page.number)
            # Anchors must appear in template order; this suppresses false positives such
            # as body text that happens to start like a later section heading.
            cuts: list[tuple[float, str]] = []
            for line in page.lines:
                for spec in template.sections:
                    if spec.key in found or not spec.anchor.matches(line.squashed):
                        continue
                    if current is None or order[spec.key] > order[current]:
                        cuts.append((line.bbox.y0, spec.key))
                        found.append(spec.key)
                        current = spec.key
                    break

            spans: list[tuple[str, float, float]] = []
            prev_key = self._carried_over(page.number, state)
            prev_y = 0.0
            for y, key in cuts:
                if prev_key is not None and y > prev_y:
                    spans.append((prev_key, prev_y, y))
                prev_key, prev_y = key, y
            if prev_key is not None:
                spans.append((prev_key, prev_y, 1.01))
            page.section_spans = spans
            routing[page.number] = [s for s, _, _ in spans]

        state.sections_found = found
        missing = [s.key for s in template.sections if s.key not in found]
        if not found:
            self.issue(
                state,
                Severity.ERROR,
                IssueCode.TEMPLATE_MISMATCH,
                f"no section of template {template.id!r} was recognised in this document",
            )
        attachments = sorted({p.number for p in state.pages} - state.form_pages)
        summary = "; ".join(f"p{n}: {', '.join(s) or '-'}" for n, s in routing.items())
        self.tell(
            state,
            "sections_routed",
            summary,
            {"routing": routing, "missing_sections": missing, "attachment_pages": attachments},
        )

    @staticmethod
    def _carried_over(page_number: int, state: DocumentState) -> str | None:
        """Section continuing from the previous page (until this page starts a new one)."""
        if page_number == 1:
            return None
        prev = state.pages[page_number - 2].section_spans
        return prev[-1][0] if prev else None
