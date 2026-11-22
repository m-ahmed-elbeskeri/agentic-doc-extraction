/**
 * A case report's view state. URL part: view, field, review filter. Local part: result filter,
 * flash counter, page-view choices. One reducer holds both.
 *
 *   user action --dispatch--> reduce: caseViewReducer, then `write` = the new URL part
 *                             layout effect: writeParams(write)  (one write per render)
 *   URL change  --render----> reduce "read": URL part re-read, local part kept, nothing written
 *
 * The URL keeps the view asked for, not the fallback shown, so a link to Changed works once B loads.
 */
import { useLayoutEffect, useReducer } from "react";

import type { EvalCase } from "@/api/types";
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";

import type { CaseView } from "./caseViews";
import type { CaseViewAction, CaseViewState } from "./caseViewState";
import { caseViewReducer, INITIAL_LOCAL, shownView, stateFrom, toAddress } from "./caseViewState";

/** Where the URL part was last read from; any change re-reads it. */
interface Source {
  params: URLSearchParams;
  evalCase: EvalCase;
  fallback: CaseView;
}

interface HookState {
  view: CaseViewState;
  read: Source;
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

export function useCaseViewState(evalCase: EvalCase, offered: CaseView[], fallback: CaseView) {
  const params = useHashParams();
  const [s, dispatch] = useReducer(reduce, null, () => ({
    view: stateFrom(params, evalCase, fallback, INITIAL_LOCAL),
    read: { params, evalCase, fallback },
    write: null,
  }));
  if (s.read.params !== params || s.read.evalCase !== evalCase || s.read.fallback !== fallback)
    dispatch({ type: "read", source: { params, evalCase, fallback } });

  useLayoutEffect(() => {
    if (s.write) writeParams(s.write);
  }, [s.write]);

  const act: (action: CaseViewAction) => void = dispatch;
  return { ...s.view, view: shownView(s.view.view, offered, fallback), dispatch: act };
}
