import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { nearLimit, type LimitNear, type PlanLimits } from '../core/gatewayInfo';
import type { ServerSource } from '../core/serverStats';

/**
 * Plan limits move slowly and the read is slow on Hermes; every chat shares one
 * answer for a few minutes. The cache lapses before the next poll, so every
 * tick reads afresh rather than landing just inside a still-valid entry.
 */
const LIMITS_TTL_MS = 4 * 60 * 1000;
const LIMITS_POLL_MS = 5 * 60 * 1000;
const cache = new WeakMap<ServerSource, { at: number; limits: Promise<PlanLimits | null> }>();

function cachedLimits(server: ServerSource): Promise<PlanLimits | null> {
  const hit = cache.get(server);
  if (hit && Date.now() - hit.at < LIMITS_TTL_MS) return hit.limits;
  const limits = server.info!.limits().catch(() => null);
  cache.set(server, { at: Date.now(), limits });
  return limits;
}

/**
 * The plan limit near enough for the context ring's dot (1.4), or null: no
 * dashboard, no route, nothing reported, or nothing near. `provider` narrows it
 * to the chat's own provider when that is known.
 */
export function useLimitNear(server: ServerSource | null | undefined, provider: string | null): LimitNear | null {
  const [limits, setLimits] = useState<PlanLimits | null>(null);
  useEffect(() => {
    setLimits(null);
    if (!server?.info) return;
    let live = true;
    const load = () => void cachedLimits(server).then((l) => live && setLimits(l));
    load();
    const timer = setInterval(load, LIMITS_POLL_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && load());
    return () => {
      live = false;
      clearInterval(timer);
      sub.remove();
    };
  }, [server]);
  return nearLimit(limits, { activeProvider: provider });
}
