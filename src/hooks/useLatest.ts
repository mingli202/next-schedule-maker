import { useEffect, useRef } from "react";

/**
 * A ref always holding the latest given value, for event handlers that need a
 * value without changing their identity when it changes, e.g. analytics
 * properties
 * */
export function useLatest<T>(value: T) {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  });

  return ref;
}
