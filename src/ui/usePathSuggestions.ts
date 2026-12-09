import { useEffect, useState } from 'react';
import { atToken, completionWord, type AtToken, type PathItem } from '../core/atPaths';
import type { Gateway } from '../core/gateway';

/** Gateways that answered "@" with an error: older Hermes without complete.path. Asked again after a restart. */
const unsupported = new WeakSet<Gateway>();

export type PathSuggestions =
  | { kind: 'none' }
  | { kind: 'items'; token: AtToken; items: PathItem[] }
  /** The chat has no live session in this app yet, so its folder is not known. */
  | { kind: 'needs-session'; token: AtToken }
  /** The query points outside the chat's folder. */
  | { kind: 'outside'; token: AtToken };

const DEBOUNCE_MS = 180;

export function usePathSuggestions(gateway: Gateway, sessionId: string, draft: string, enabled: boolean): PathSuggestions {
  const [result, setResult] = useState<PathSuggestions>({ kind: 'none' });
  const token = enabled && gateway.completePath && !unsupported.has(gateway) ? atToken(draft) : null;
  const query = token?.query ?? null;
  const start = token?.start ?? -1;

  useEffect(() => {
    if (query === null || !gateway.completePath) {
      setResult({ kind: 'none' });
      return;
    }
    const tok = { start, query };
    if (completionWord(query) === null) {
      setResult({ kind: 'outside', token: tok });
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      gateway.completePath!(sessionId, query).then(
        (items) => {
          if (!live) return;
          setResult(items === null ? { kind: 'needs-session', token: tok } : { kind: 'items', token: tok, items });
        },
        () => {
          unsupported.add(gateway);
          if (live) setResult({ kind: 'none' });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [gateway, sessionId, query, start]);

  // A stale answer for an earlier word never shows under a different one.
  if (query === null) return { kind: 'none' };
  if (result.kind !== 'none' && (result.token.query !== query || result.token.start !== start)) return { kind: 'none' };
  return result;
}
