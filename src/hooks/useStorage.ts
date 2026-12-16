import { useCallback, useEffect, useRef, useState } from "react";
import { isFunction } from "src/lib/utils";

/**
 * Helper hook for getting data from local or session storage
 * */
function useStorage<T>(
  defaultValue: T,
  key: string,
  getStorage: () => Storage | undefined,
  onLoad?: (v: T) => void,
) {
  const keyRef = useRef(key);
  const storageRef = useRef(getStorage());
  const defaultValueRef = useRef(defaultValue);
  const onLoadRef = useRef(onLoad);

  const [state, setState] = useState<T>(defaultValue);
  /** the latest value, updates read it instead of writing storage in a state updater */
  const latestRef = useRef<T>(defaultValue);

  const update = useCallback((newValue: T | ((prev: T) => T)) => {
    const prev = latestRef.current;
    const nextValue = isFunction(newValue) ? newValue(prev) : newValue;

    // unchanged: no write, no re-render
    if (Object.is(nextValue, prev)) {
      return;
    }

    latestRef.current = nextValue;
    storageRef.current?.setItem(keyRef.current, JSON.stringify(nextValue));
    setState(nextValue);
  }, []);

  const remove = useCallback(() => {
    storageRef.current?.removeItem(keyRef.current);
    latestRef.current = defaultValueRef.current;
    setState(defaultValueRef.current);
  }, []);

  useEffect(() => {
    const storage = storageRef.current;
    const val = (() => {
      if (typeof window === "undefined" || !storage) {
        return defaultValueRef.current;
      }

      const data = storageRef.current?.getItem(keyRef.current);

      if (!data) {
        return defaultValueRef.current;
      }

      try {
        const parsedData = JSON.parse(data);

        return parsedData as T;
      } catch {
        return defaultValueRef.current;
      }
    })();

    latestRef.current = val;

    if (onLoadRef.current) {
      onLoadRef.current(val);
    }

    setState(val);
  }, []);

  return [state, update, remove] as const;
}

const getSessionStorage = () =>
  typeof sessionStorage === "undefined" ? undefined : sessionStorage;

const getLocalStorage = () =>
  typeof localStorage === "undefined" ? undefined : localStorage;

/**
 * Gets the value stored at the given key in session storage
 * */
export const useSessionStorage = <T>(
  defaultValue: T,
  key: string,
  onLoad?: (v: T) => void,
) => useStorage(defaultValue, key, getSessionStorage, onLoad);

/**
 * Gets the value stored at the given key in local storage
 * */
export const useLocalStorage = <T>(
  defaultValue: T,
  key: string,
  onLoad?: (v: T) => void,
) => useStorage(defaultValue, key, getLocalStorage, onLoad);
