import { useCallback, useEffect, useState } from 'react';

/** Small data loader: returns [data, error, reload]. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): [T | undefined, Error | null, () => void] {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error | null>(null);
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);
  useEffect(() => {
    let alive = true;
    fn().then(
      (d) => alive && (setData(d), setError(null)),
      (e) => alive && setError(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return [data, error, reload];
}
