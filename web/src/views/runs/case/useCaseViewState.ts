/** A case report's view state: view, field and review filter in the URL, the result filter, flash
 *  counter and page-view choices local (hooks/useUrlBackedReducer has the flow). The URL keeps the
 *  view asked for, not the fallback shown, so a link to Changed works once B loads. */
import type { EvalCase } from "@/api/types";
import { useUrlBackedReducer } from "@/hooks/useUrlBackedReducer";

import type { CaseView } from "./caseViews";
import type { CaseViewAction, CaseViewState } from "./caseViewState";
import { caseViewReducer, INITIAL_LOCAL, shownView, stateFrom, toAddress } from "./caseViewState";

const localOf = ({ filter, pulse, pageChoice }: CaseViewState) => ({ filter, pulse, pageChoice });

export function useCaseViewState(evalCase: EvalCase, offered: CaseView[], fallback: CaseView) {
  const [state, dispatch] = useUrlBackedReducer<CaseViewState, CaseViewAction>({
    inputs: [evalCase, fallback],
    read: (params, prev) => stateFrom(params, evalCase, fallback, prev ? localOf(prev) : INITIAL_LOCAL),
    reduce: caseViewReducer,
    toUrl: (s) => toAddress(s, evalCase.id),
  });
  return { ...state, view: shownView(state.view, offered, fallback), dispatch };
}
