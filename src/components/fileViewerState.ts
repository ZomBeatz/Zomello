import { create } from "zustand";

/**
 * Which stored files are open in the file viewer (FileViewer.tsx, which loads the first time a file is opened).
 */

/** A stored file to show: an attachment, a chat file, a form upload. */
export interface ViewFile {
  name: string;
  url: string;
  size?: number;
  mime?: string;
}

export const useViewer = create<{ files: ViewFile[]; index: number }>(() => ({ files: [], index: 0 }));

/** Show a stored file inside Zomello (with the others, to page through with the arrow keys). */
export function viewFile(file: ViewFile, all?: ViewFile[]) {
  const files = all?.some((f) => f.url === file.url) ? all : [file];
  useViewer.setState({ files, index: Math.max(0, files.findIndex((f) => f.url === file.url)) });
}
