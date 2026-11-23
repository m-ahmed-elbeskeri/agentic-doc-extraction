import { useState } from "react";

import { hasApiToken, startSession } from "@/api/auth";
import { onResetModuleState } from "@/lib/moduleState";

export interface ImageStatus {
  src: string; // for the <img>: the URL, or once retried a cache-busted copy of it
  ready: boolean; // the image at this URL has loaded
  failed: boolean; // it could not be loaded
  onLoad: () => void; // for the <img>
  onError: () => void;
  /** Asks for a failed image again (a Try again button), past any failure the browser cached. */
  retry: () => void;
}

/** The same image, past any cached failure: `n` tells one try from the next. */
const retried = (url: string, n: number) => `${url}${url.includes("?") ? "&" : "?"}retry=${n}`;

/** One renewal shared by every image that fails meanwhile. True unless the token was refused: an
 *  unreachable server is worth one more try of the image. */
let renewing: Promise<boolean> | null = null;
const renewSession = (): Promise<boolean> =>
  (renewing ??= startSession()
    .then((outcome) => outcome !== "refused")
    .finally(() => {
      renewing = null;
    }));

onResetModuleState(() => {
  renewing = null;
});

interface Shown {
  url: string;
  ok: boolean | null; // null: loading (again)
  retry: boolean; // the image is asked for again, after the session was renewed
  tries: number; // Try again presses for this URL
}

/** For `<img key={url} src={status.src}>`. Kept by URL, so a new URL starts as loading and overlays wait
 *  for it rather than draw over the old image. Images are authorised by the session cookie, which
 *  expires: a failed image renews the session once (when a token is known) and is asked for again,
 *  and only a second failure is reported. */
export function useImageStatus(url: string): ImageStatus {
  const [shown, setShown] = useState<Shown | null>(null);
  const mine = shown?.url === url ? shown : null;
  const tries = mine?.tries ?? 0;
  const settle = (ok: boolean) => setShown({ url, ok, retry: mine?.retry ?? false, tries });
  // Each try its own address: Try again presses count by two, a renewal's retry adds one.
  const asked = 2 * tries + (mine?.retry ? 1 : 0);
  return {
    src: asked ? retried(url, asked) : url,
    ready: mine?.ok === true,
    failed: mine?.ok === false,
    onLoad: () => settle(true),
    onError: () => {
      if (mine?.retry || !hasApiToken()) return settle(false);
      // Loading until the renewal answers; a URL changed meanwhile is left alone.
      setShown({ url, ok: null, retry: false, tries });
      void renewSession().then((renewed) =>
        setShown((now) =>
          now?.url === url && !now.retry ? { url, ok: renewed ? null : false, retry: renewed, tries } : now,
        ),
      );
    },
    // A new try: loading again under a new address, so the browser asks the server rather than reuse
    // its failure; the session is renewed again if that fails too.
    retry: () => setShown({ url, ok: null, retry: false, tries: tries + 1 }),
  };
}
