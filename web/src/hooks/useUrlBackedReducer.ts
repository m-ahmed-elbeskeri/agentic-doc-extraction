/**
 * A reducer whose state is partly in the URL (links and Back restore it) and partly local.
 *
 *   action       -> reduce(state, action); `write` = toUrl(new state)
 *                   layout effect: writeParams(write)         one URL write per render
 *   URL change   -> during render: state = read(params, state)  URL part re-read, local kept,
 *   inputs change   (React re-runs the render, no extra commit)   nothing written back
 *
 * Several actions in one event chain in the reducer and write the URL once. A URL change is
 * never written back, so a link elsewhere (another case) is left as it is.
 */
import { useCallback, useLayoutEffect, useReducer } from "react";

import { writeParams } from "@/lib/address";

import { useHashParams } from "./useAddress";

export interface UrlBackedSpec<S, A> {
  /** Besides the URL, what reading it depends on (compared by identity). */
  inputs: readonly unknown[];
  /** The state from the URL; `prev` supplies the local part (null at first). */
  read: (params: URLSearchParams, prev: S | null) => S;
  reduce: (state: S, action: A) => S;
  /** The URL params a state puts in the URL (null removes one). */
  toUrl: (state: S) => Record<string, string | null>;
}

interface Box<S> {
  state: S;
  params: URLSearchParams;
  inputs: readonly unknown[];
  write: Record<string, string | null> | null;
}

type Msg<A> = { kind: "act"; action: A } | { kind: "read"; params: URLSearchParams; inputs: readonly unknown[] };

const changed = (a: readonly unknown[], b: readonly unknown[]) =>
  a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));

export function useUrlBackedReducer<S, A>(spec: UrlBackedSpec<S, A>): [S, (action: A) => void] {
  const params = useHashParams();
  const { inputs, read, reduce, toUrl } = spec;
  const [box, dispatch] = useReducer(
    (b: Box<S>, msg: Msg<A>): Box<S> => {
      if (msg.kind === "read")
        return { ...b, state: read(msg.params, b.state), params: msg.params, inputs: msg.inputs };
      const state = reduce(b.state, msg.action);
      return { ...b, state, write: toUrl(state) };
    },
    null,
    (): Box<S> => ({ state: read(params, null), params, inputs, write: null }),
  );
  if (box.params !== params || changed(box.inputs, inputs)) dispatch({ kind: "read", params, inputs });

  useLayoutEffect(() => {
    if (box.write) writeParams(box.write);
  }, [box.write]);

  const act = useCallback((action: A) => dispatch({ kind: "act", action }), []); // stable, as dispatch is
  return [box.state, act];
}
