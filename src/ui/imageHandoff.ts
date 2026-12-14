import { isLocalImageUri } from '../core/localMedia';

/**
 * Hands a picture to the full-screen viewer (src/app/image.tsx) by a short id,
 * so a large data: URL never travels in route params. Only addresses the app
 * already holds are accepted (data: and file:); the viewer never fetches.
 * Held in memory only, and only the last few, so nothing is kept on disk.
 */

export interface HeldImage {
  uri: string;
  /** What the screen reader says for the picture. */
  label: string;
  /** Present where the source allows Save a copy. */
  save?: () => Promise<void>;
}

const KEEP = 3;
const held = new Map<string, HeldImage>();
let next = 0;

/** Keep a picture for the viewer and return its id, or null when the address is not one the app holds. */
export function holdImage(image: HeldImage): string | null {
  if (!isLocalImageUri(image.uri)) return null;
  const id = `img${++next}`;
  held.set(id, image);
  while (held.size > KEEP) {
    const oldest = held.keys().next().value;
    if (oldest === undefined) break;
    held.delete(oldest);
  }
  return id;
}

export function heldImage(id: string | undefined): HeldImage | undefined {
  return id ? held.get(id) : undefined;
}

export function releaseImage(id: string | undefined): void {
  if (id) held.delete(id);
}
