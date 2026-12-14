import { createImageHandoff, type HeldImage } from '../core/imageHandoff';

/**
 * The app's one picture handoff to the full-screen viewer (src/app/image.tsx).
 * The rules, and their tests, are in src/core/imageHandoff.ts.
 */

export type { HeldImage };

const store = createImageHandoff();

export const holdImage = (image: HeldImage): string | null => store.hold(image);
export const heldImage = (id: string | undefined): HeldImage | undefined => store.get(id);
export const releaseImage = (id: string | undefined): void => store.release(id);
