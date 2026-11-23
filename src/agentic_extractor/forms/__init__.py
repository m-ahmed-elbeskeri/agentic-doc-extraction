"""Each form's output contract, found from its template id (see :mod:`.contract`).

Importing this package registers the built-in forms: every subpackage of ``forms/`` is
imported, and each registers itself with :func:`register_form` (as
:mod:`agentic_extractor.forms.aj_bell_bare_trust` does). A new form is one more subpackage,
with no edit here; a form shipped in another distribution is a plug-in
(:mod:`agentic_extractor.plugins`).
"""

import importlib
import pkgutil

from agentic_extractor.errors import UnknownForm
from agentic_extractor.forms.contract import (
    Finding,
    FormContract,
    FormSettings,
    RuleInputs,
    form_contract,
    forms,
    load_template,
    register_form,
)

for _found in pkgutil.iter_modules(__path__):
    if _found.ispkg:  # a form; contract.py is the only module beside them
        importlib.import_module(f"{__name__}.{_found.name}")

__all__ = [
    "Finding",
    "FormContract",
    "FormSettings",
    "RuleInputs",
    "UnknownForm",
    "form_contract",
    "forms",
    "load_template",
    "register_form",
]
