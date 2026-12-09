import { useEffect, useState } from 'react';
import { atToken, completionWord, type AtToken, type PathItem } from '../core/atPaths';
import type { Gateway } from '../core/gateway';
import { RpcError } from '../core/rpcSocket';

/** Gateways that answered "@" with an error: older Hermes without complete.path. Asked again after a restart. */
const unsupported = new WeakSet<Gateway>();

type Token = AtToken & { sessionId: string };

export type PathSuggestions =
  | { kind: 'none' }
  | { kind: 'items'; token: Token; items: PathItem[] }
  /** The chat has no live session in this app yet, so its folder is not known. */
  | { kind: 'needs-session'; token: Token }
  /** The query points outside the chat's folder. */
  | { kind: 'outside'; token: Token };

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
    const tok = { start, query, sessionId };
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
        (e: unknown) => {
          // Only "no such method" means an older Hermes; a timeout or a dropped socket is asked again next time.
          if (e instanceof RpcError && e.code === -32601) unsupported.add(gateway);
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
  if (result.kind !== 'none' && (result.token.query !== query || result.token.start !== start || result.token.sessionId !== sessionId)) {
    return { kind: 'none' };
  }
  return result;
}
