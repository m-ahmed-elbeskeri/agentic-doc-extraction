import { useState } from "react";

export interface ImageStatus {
  ready: boolean; // the image at this URL has loaded
  failed: boolean; // it could not be loaded
  onLoad: () => void; // for the <img>
  onError: () => void;
}

/** For `<img key={url} src={url}>`. Kept by URL, so a new URL starts as loading and overlays wait for
 *  it rather than draw over the old image. */
export function useImageStatus(url: string): ImageStatus {
  const [shown, setShown] = useState<{ url: string; ok: boolean } | null>(null);
  const settled = shown?.url === url;
  return {
    ready: settled && shown.ok,
    failed: settled && !shown.ok,
    onLoad: () => setShown({ url, ok: true }),
    onError: () => setShown({ url, ok: false }),
  };
}
