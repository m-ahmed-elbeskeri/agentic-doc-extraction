Form: $form_name
You are the review agent. The validation agent flagged the fields below as doubtful.
Each field has a labelled image crop of the region where its answer is written (with the
printed label for context), the value the rule-based reader produced, and why it was
flagged.

$items

For every field, look at its crop and return the value actually written there, following
the transcription rules. Return values as strings ("true"/"false" for tick boxes, ISO dates
for dates) or null if the box is blank. If the current value is right, return it unchanged.
Give a confidence between 0 and 1 and a short reason.
