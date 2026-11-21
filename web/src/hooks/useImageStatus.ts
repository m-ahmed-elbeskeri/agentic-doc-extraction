import { useState } from "react";

export interface ImageStatus {
  ready: boolean; // the image at this URL has loaded
  failed: boolean; // it could not be loaded
  onLoad: () => void; // for the <img>
  onError: () => void;
}

/**
 * Whether the image at `url` has loaded or failed, for an `<img key={url} src={url}>`. Kept by
 * URL, so a new URL (another page, or the same page of a new run) starts as loading, and
 * whatever is drawn over the image waits for it rather than drawing over the old one.
 */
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
