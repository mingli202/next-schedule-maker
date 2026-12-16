import { useCallback, useEffect, useState } from "react";
import { capture } from "src/lib/analytics";
import { LocalStorageKey } from "src/lib/storageKeys";

/**
 * Opens the release notes once per version
 * @param version the latest version, undefined when there is none
 * */
export function useReleaseNotes(version: string | undefined) {
  const key = LocalStorageKey.LAST_SEEN_VERSION;
  const [shouldOpen, setShouldOpen] = useState<boolean>(false);

  useEffect(() => {
    if (version && localStorage.getItem(key) !== version) {
      capture("release_notes_opened", { auto_opened: true });
      setShouldOpen(true);
    }
  }, [version]);

  const close = useCallback(() => {
    setShouldOpen(false);
    if (version) {
      localStorage.setItem(key, version);
    }
  }, [version]);

  const open = useCallback(() => {
    capture("release_notes_opened", { auto_opened: false });
    setShouldOpen(true);
  }, []);

  return { shouldOpen, open, close } as const;
}
