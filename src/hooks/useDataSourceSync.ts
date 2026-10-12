import { useEffect } from "react";
import { useDataSourceStore } from "src/lib/store/data-source";
import { useUserUploads } from "./useUserUploads";

/**
 * Restores the persisted data source after mount and falls back to the
 * official data when the selected upload no longer exists
 * */
export function useDataSourceSync() {
  const selection = useDataSourceStore((s) => s.selection);
  const setSelection = useDataSourceStore((s) => s.setSelection);
  const userUploads = useUserUploads();

  useEffect(() => {
    void useDataSourceStore.persist.rehydrate();
  }, []);

  useEffect(() => {
    // undefined = logged out or loading: keep the choice for when it loads
    if (selection.type !== "upload" || userUploads === undefined) {
      return;
    }

    if (!userUploads.some((u) => u.userUploadId === selection.userUploadId)) {
      setSelection({ type: "official" });
    }
  }, [selection, userUploads, setSelection]);
}
