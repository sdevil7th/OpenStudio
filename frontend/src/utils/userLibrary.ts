export interface LibraryEntry {
  path: string; name: string; size: number; modified: number;
  favorite: boolean; tags: string[]; status: "ready" | "missing" | "changed";
}
export interface LibrarySnapshot {
  success: true; roots: { path: string; available: boolean }[]; entries: LibraryEntry[];
  total: number; indexedCount: number; offset: number; scanning: boolean; scanMessage: string;
}
export interface LibraryRequest {
  action: "query" | "addRoot" | "removeRoot" | "scan" | "annotate";
  path?: string; favorite?: boolean; tags?: string[]; query?: string; favoritesOnly?: boolean; offset?: number;
}
export function libraryTags(text: string): string[] {
  const tags = text.split(",").map(tag => tag.trim()).filter(Boolean);
  if (tags.length > 8 || tags.some(tag => tag.length > 32 || /[\u0000-\u001f\u007f]/.test(tag)))
    throw new Error("Use up to eight comma-separated tags, each 1–32 characters.");
  return tags.filter((tag, index) => tags.findIndex(other => other.toLowerCase() === tag.toLowerCase()) === index);
}
