"""What a model costs, for the cost metric: USD per million input and output tokens.

A run is priced from this table by the model it used (``vlm.model``, ``vlm.escalate_model``),
so switching the model (``--set vlm.model=...``, the web app's Model control) switches the
price with it. ``vlm.price_*_per_mtok`` set in a profile override the table (a local model
is free: 0); a model that is in neither is reported as "unpriced", never at another's price.

Costs are estimates from token counts: thinking tokens are billed as output but a hand-off
answer has none, so the hand-off figures are lower bounds on what a live run costs.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True, slots=True)
class Prices:
    """USD per million input and output tokens of one model; None: not priced."""

    input_per_mtok: float | None = None
    output_per_mtok: float | None = None
    model: str = field(default="", compare=False)  # the model they are the prices of


# Anthropic list prices per million tokens (input, output). Add a model here to price it.
PRICES: dict[str, tuple[float, float]] = {
    "claude-opus-5-5": (4.0, 20.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-haiku-5-5": (0.10, 0.50),
}


def prices_for(
    model: str | None, input_per_mtok: float | None = None, output_per_mtok: float | None = None
) -> Prices:
    """The prices of ``model``: the ones given where set, else the table's, else unpriced.

    A provider prefix is ignored (``anthropic/claude-opus-5-5`` for LiteLLM).
    """
    listed_in, listed_out = PRICES.get((model or "").rsplit("/", 1)[-1], (None, None))
    return Prices(
        input_per_mtok if input_per_mtok is not None else listed_in,
        output_per_mtok if output_per_mtok is not None else listed_out,
        model or "",
    )
