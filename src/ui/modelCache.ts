import type { Gateway, ModelList } from '../core/gateway';

/** model.options is slow on Hermes (pricing, provider probes); the header check reuses a recent answer. */
const MODELS_TTL_MS = 3 * 60 * 1000;
const modelCache = new WeakMap<Gateway, Map<string, { at: number; list: Promise<ModelList> }>>();

export function cachedModels(gateway: Gateway, id: string): Promise<ModelList> {
  let byChat = modelCache.get(gateway);
  if (!byChat) modelCache.set(gateway, (byChat = new Map()));
  const hit = byChat.get(id);
  if (hit && Date.now() - hit.at < MODELS_TTL_MS) return hit.list;
  const list = gateway.listModels!(id);
  byChat.set(id, { at: Date.now(), list });
  list.catch(() => byChat!.delete(id));
  return list;
}

/** Forget cached model lists, after a switch in the model sheet. */
export function forgetCachedModels(gateway: Gateway): void {
  modelCache.delete(gateway);
}
