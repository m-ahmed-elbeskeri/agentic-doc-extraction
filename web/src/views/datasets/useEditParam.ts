/** `?edit=1` on a dataset's page opens its form, so a link or a reload opens it again. */
import { useHashParams } from "@/hooks/useAddress";
import { writeParams } from "@/lib/address";

/** Open pushes an entry, so Back closes the form (its leave guard asks first while it has changes).
 *  Close replaces the entry with the dataset's page without `edit`, whatever came before it, keeping
 *  the rest of the address (the case shown): Back from there is never the form again. */
export function useEditParam() {
  const editing = useHashParams().get("edit") === "1";
  return {
    editing,
    openEditor: () => writeParams({ edit: "1" }, true),
    closeEditor: () => writeParams({ edit: null }),
  };
}
