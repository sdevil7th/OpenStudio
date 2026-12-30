export interface RenderMetadata {
  /** Old projects keep their saved text without enabling embedding implicitly. */
  enabled?: boolean;
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: string;
  description: string;
  isrc: string;
}
export type RenderMetadataTags = Partial<Omit<RenderMetadata, "enabled">>;
export const renderMetadataFields = ["title", "artist", "album", "genre", "year", "description", "isrc"] as const;
export function supportsRenderMetadata(format: string): boolean {
  return ["wav", "mp3", "ogg"].includes(format.toLowerCase());
}

/** Each output gets an explicit allowlist; secondary outputs use their own format. */
export function renderMetadataForFormat(metadata: RenderMetadata, format: string): RenderMetadataTags {
  if (!metadata.enabled || !supportsRenderMetadata(format)) return {};
  const tags: RenderMetadataTags = {};
  for (const field of renderMetadataFields) {
    if (field === "isrc" && format.toLowerCase() === "ogg") continue;
    const value = metadata[field];
    if (typeof value !== "string") throw new Error(`Metadata ${field} must be text.`);
    const clean = field === "isrc" ? value.replace(/-/g, "").trim().toUpperCase() : value.trim();
    if (!clean) continue;
    const maximum = field === "description" ? 4096 : 1024;
    if (new TextEncoder().encode(clean).length > maximum
        || (field === "description" ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/).test(clean))
      throw new Error(`Metadata ${field} is too long or contains unsupported control characters.`);
    if (field === "year" && !/^\d{4}$/.test(clean)) throw new Error("Metadata year must contain four digits.");
    if (field === "isrc" && !/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(clean))
      throw new Error("ISRC must contain a country code, registrant code and seven digits (for example GB-AAA-26-12345).");
    tags[field] = clean;
  }
  return tags;
}
