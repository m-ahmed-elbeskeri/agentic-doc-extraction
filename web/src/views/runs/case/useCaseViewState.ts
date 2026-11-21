import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { EvalCase } from "../../../api/types";
import { useHashParams } from "../../../hooks/useAddress";
import { hashParams, writeParams } from "../../../lib/address";
import type { CaseView } from "./caseViews";
import type { CaseViewAction } from "./caseViewState";
import { caseViewReducer, INITIAL_LOCAL, shownView, stateFrom, toAddress } from "./caseViewState";

/** A case report's view, filters and focused field. The view, field and review filter live in
 *  the URL (so links and Back work); the rest is local state. The URL keeps the view asked for,
 *  not the fallback shown, so a link to Changed still works once the compared run loads. */
export function useCaseViewState(evalCase: EvalCase, offered: CaseView[], fallback: CaseView) {
  const params = useHashParams();
  const [local, setLocal] = useState(INITIAL_LOCAL);
  const state = useMemo(() => stateFrom(params, evalCase, fallback, local), [params, evalCase, fallback, local]);
  // The local state as last dispatched, so two actions in one event build on each other.
  const localNow = useRef(local);
  useLayoutEffect(() => {
    localNow.current = local;
  }, [local]);
  const dispatch = useCallback(
    (action: CaseViewAction) => {
      const next = caseViewReducer(stateFrom(hashParams(), evalCase, fallback, localNow.current), action);
      // The local part and the URL part both come from this one next state.
      const nextLocal = { filter: next.filter, pulse: next.pulse, pageChoice: next.pageChoice };
      localNow.current = nextLocal;
      setLocal(nextLocal);
      writeParams(toAddress(next, evalCase.id));
    },
    [evalCase, fallback],
  );
  return { ...state, view: shownView(state.view, offered, fallback), dispatch };
}
