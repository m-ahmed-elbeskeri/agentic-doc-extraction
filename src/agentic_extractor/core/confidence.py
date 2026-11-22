"""Every fixed confidence the agents give or apply, in one place, with what each means.

A reading's confidence decides whether its field goes to review (below
``pipeline.review_confidence_threshold``, 0.75 by default, 0.9 in the review profiles) and
whether a review answer settles it. These values are part of the kept hand-off answers'
questions (which fields are asked about), so changing one means asking the models again.
"""

from __future__ import annotations

# Factors applied to a reading's own confidence.
REPAIR_CONFIDENCE_FACTOR = 0.85  # a value repaired from what was read (normaliser, a model)
INVALID_CONFIDENCE_FACTOR = 0.5  # a value still invalid after normalisation (once per value)

# Confidences given outright.
RECONCILED_CONFIDENCE = 0.85  # at most: a name mended to agree with other fields
MAX_REVIEW_CONFIDENCE = 0.95  # a model's answer never counts as certain
VLM_DEFAULT_CONFIDENCE = 0.9  # a value a model read from whole pages (it gives no confidence)
BLANK_BOX_CONFIDENCE = 0.9  # an empty answer box: a clear reading of "nothing written"
BOTH_TICKED_CONFIDENCE = 0.4  # both Yes and No look ticked: the inkier one, doubtfully
SIGNATURE_CONFIDENCE = 0.9  # signature ink clearly past the bar (or clearly not)
SIGNATURE_UNSURE_CONFIDENCE = 0.6  # signature ink near the bar
ATTACHMENT_CONFIDENCE = 0.9  # the document's own pages show whether something is attached
DECLARATION_CONFIDENCE = 0.85  # inferred from the declaration wording and a signature
