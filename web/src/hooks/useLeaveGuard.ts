import { useEffect } from "react";

import { leaveGuards } from "@/lib/leaveGuards";

/** While `dirty`, the app asks `question` (with window.confirm) before anything leaves the page: a
 *  link, Back or Forward, closing the tab (lib/leaveGuards). Returns `confirmCancel` for the form's
 *  own Cancel: it asks the same question when there are changes, and says whether the form may close.
 *  When it may, the navigation that follows is let through without asking again. */
export function useLeaveGuard(dirty: boolean, question: string): () => boolean {
  useEffect(() => {
    if (!dirty) return;
    return leaveGuards.add(() => !window.confirm(question));
  }, [dirty, question]);
  return () => {
    if (dirty && !window.confirm(question)) return false;
    leaveGuards.allowNext();
    return true;
  };
}
