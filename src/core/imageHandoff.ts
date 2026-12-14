import { isLocalImageUri } from './localMedia';

/**
 * Hands a picture to the full-screen viewer by a short id, so a large data:
 * URL never travels in route params. Only addresses the app already holds are
 * accepted (data: and file:); the viewer never fetches. Held in memory only,
 * and only the last few, so nothing is kept on disk. The app's one store is
 * in src/ui/imageHandoff.ts.
 */

export interface HeldImage {
  uri: string;
  /** What the screen reader says for the picture. */
  label: string;
  /** Present where the source allows Save a copy. */
  save?: () => Promise<void>;
}

export interface ImageHandoff {
  /** Keep a picture for the viewer and return its id, or null when the address is not one the app holds. */
  hold(image: HeldImage): string | null;
  get(id: string | undefined): HeldImage | undefined;
  release(id: string | undefined): void;
}

/** How many pictures are held at once; the oldest goes first. */
export const IMAGE_HANDOFF_KEEP = 3;

export function createImageHandoff(keep: number = IMAGE_HANDOFF_KEEP): ImageHandoff {
  const held = new Map<string, HeldImage>();
  let next = 0;
  return {
    hold(image) {
      if (!isLocalImageUri(image.uri)) return null;
      const id = `img${++next}`;
      held.set(id, image);
      while (held.size > keep) {
        const oldest = held.keys().next().value;
        if (oldest === undefined) break;
        held.delete(oldest);
      }
      return id;
    },
    get: (id) => (id ? held.get(id) : undefined),
    release(id) {
      if (id) held.delete(id);
    },
  };
}
