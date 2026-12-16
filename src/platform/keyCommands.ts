/**
 * Hardware keyboard shortcuts (iPad, iPhone with a keyboard, Android tablets).
 *
 * Screens declare the shortcuts they handle with `useKeyCommands`; the union of
 * everything mounted is registered with the native module, and the most
 * recently mounted handler for a key wins, so the approval sheet's Escape
 * beats the chat's. Without the native module (Expo Go, web, tests) this is a
 * no-op.
 */

import { useEffect, useRef } from 'react';
import { isLocked } from './privacy';

import { addKeyListener, keysAvailable, setCommands, type KeyModifier, type NativeKeyCommand } from '../../modules/pocketgate-keys';

export interface KeyCommand {
  input: string;
  modifiers?: KeyModifier[];
  title: string;
  run(): void;
}

interface Entry {
  token: number;
  commands: KeyCommand[];
}

const entries: Entry[] = [];
let nextToken = 1;
let listening: (() => void) | null = null;

const idOf = (c: Pick<KeyCommand, 'input' | 'modifiers'>) => `${[...(c.modifiers ?? [])].sort().join('+')}:${c.input}`;

function sync() {
  const seen = new Map<string, NativeKeyCommand>();
  for (const entry of entries) {
    for (const c of entry.commands) seen.set(idOf(c), { id: idOf(c), input: c.input, modifiers: c.modifiers ?? [], title: c.title });
  }
  setCommands([...seen.values()]);
}

function dispatch(id: string) {
  // Locked (D133): on iOS the commands reach the app above any modal, so the lock cover stops them here.
  if (isLocked()) return;
  for (let i = entries.length - 1; i >= 0; i--) {
    const match = entries[i]!.commands.find((c) => idOf(c) === id);
    if (match) {
      match.run();
      return;
    }
  }
}

/** Register shortcuts while the calling component is mounted. `enabled: false` withdraws them. */
export function useKeyCommands(commands: KeyCommand[], enabled = true): void {
  const latest = useRef(commands);
  latest.current = commands;
  const signature = commands.map((c) => `${idOf(c)}=${c.title}`).join('|');

  useEffect(() => {
    if (!keysAvailable || !enabled) return;
    const entry: Entry = {
      token: nextToken++,
      // Handlers read through the ref, so a re-render never needs re-registering.
      commands: latest.current.map((c) => ({ ...c, run: () => latest.current.find((x) => idOf(x) === idOf(c))?.run() })),
    };
    entries.push(entry);
    if (!listening) listening = addKeyListener(dispatch);
    sync();
    return () => {
      const at = entries.findIndex((e) => e.token === entry.token);
      if (at >= 0) entries.splice(at, 1);
      sync();
    };
  }, [signature, enabled]);
}
