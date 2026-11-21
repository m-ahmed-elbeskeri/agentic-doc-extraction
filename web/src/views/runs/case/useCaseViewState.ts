import { useLayoutEffect, useReducer } from "react";

import type { EvalCase } from "../../../api/types";
import { useHashParams } from "../../../hooks/useAddress";
import { writeParams } from "../../../lib/address";
import type { CaseView } from "./caseViews";
import type { CaseViewAction, CaseViewState } from "./caseViewState";
import { caseViewReducer, INITIAL_LOCAL, shownView, stateFrom, toAddress } from "./caseViewState";

/** Where the URL part was last read from: read again when any of these changes. */
interface Source {
  params: URLSearchParams;
  evalCase: EvalCase;
  fallback: CaseView;
}

interface HookState {
  view: CaseViewState;
  read: Source;
  /** The URL part after the user's last action, to write. A URL read leaves it as it is. */
  write: ReturnType<typeof toAddress> | null;
}

type HookAction = CaseViewAction | { type: "read"; source: Source };

const localOf = ({ filter, pulse, pageChoice }: CaseViewState) => ({ filter, pulse, pageChoice });

function reduce(s: HookState, action: HookAction): HookState {
  if (action.type === "read") {
    const { params, evalCase, fallback } = action.source;
    return { ...s, view: stateFrom(params, evalCase, fallback, localOf(s.view)), read: action.source };
  }
  const view = caseViewReducer(s.view, action);
  return { ...s, view, write: toAddress(view, s.read.evalCase.id) };
}

/** A case report's view, filters and focused field. The view, field and review filter live in
 *  the URL, so links and Back work; the rest is local. One reducer holds both, so several
 *  actions in one event build on each other, and one effect writes the result to the URL. The
 *  URL keeps the view asked for, not the fallback shown, so a link to Changed still works once
 *  the compared run loads. */
export function useCaseViewState(evalCase: EvalCase, offered: CaseView[], fallback: CaseView) {
  const params = useHashParams();
  const [s, dispatch] = useReducer(reduce, null, () => ({
    view: stateFrom(params, evalCase, fallback, INITIAL_LOCAL),
    read: { params, evalCase, fallback },
    write: null,
  }));
  // A link, Back or another case: the URL part is read again while rendering, as it changes.
  if (s.read.params !== params || s.read.evalCase !== evalCase || s.read.fallback !== fallback)
    dispatch({ type: "read", source: { params, evalCase, fallback } });

  useLayoutEffect(() => {
    if (s.write) writeParams(s.write);
  }, [s.write]);

  const act: (action: CaseViewAction) => void = dispatch;
  return { ...s.view, view: shownView(s.view.view, offered, fallback), dispatch: act };
}
