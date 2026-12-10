import { createContext, useContext } from 'react';

/**
 * Tap a file path in a reply to open it (1.2). The chat pane provides the
 * chat's folder and an opener; outside a chat (or with no folder) inline code
 * stays plain text.
 */
export interface FileLinks {
  folder: string;
  open(rel: string): void;
}

export const FileLinksContext = createContext<FileLinks | null>(null);

export function useFileLinks(): FileLinks | null {
  return useContext(FileLinksContext);
}
