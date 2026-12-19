import { describe, expect, it } from "vitest";
import { renderMetadataForFormat, type RenderMetadata } from "../utils/renderMetadata";

const metadata: RenderMetadata = { enabled: true, title: "Song বাংলা 🎸", artist: "Artist", album: "Album",
  genre: "Rock", year: "2026", description: "Line one\nLine two", isrc: "gb-aaa-26-12345" };
describe("export metadata", () => {
  it("keeps text from old/disabled projects opt-in", () => {
    expect(renderMetadataForFormat({ ...metadata, enabled: undefined }, "wav")).toEqual({});
    expect(renderMetadataForFormat({ ...metadata, enabled: false }, "mp3")).toEqual({});
  });
  it("preserves Unicode/newlines and canonicalises ISRC for supported writers", () => {
    for (const format of ["wav", "MP3"]) expect(renderMetadataForFormat(metadata, format))
      .toEqual({ ...Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "enabled")), isrc: "GBAAA2612345" });
  });
  it("selects each output's supported fields without mutating the project", () => {
    const before = structuredClone(metadata);
    expect(renderMetadataForFormat(metadata, "ogg")).not.toHaveProperty("isrc");
    for (const format of ["flac", "aiff", "raw"]) expect(renderMetadataForFormat(metadata, format)).toEqual({});
    expect(metadata).toEqual(before);
  });
  it("rejects malformed fields, control characters and byte-size overflow", () => {
    for (const invalid of [{ title: "x\0y" }, { artist: "line\nbreak" }, { title: "🎸".repeat(257) },
      { description: "x".repeat(4097) }, { year: "26" }, { isrc: "not-a-code" }])
      expect(() => renderMetadataForFormat({ ...metadata, ...invalid }, "wav")).toThrow();
  });
  it("omits blank fields and uses only the allowlisted tag names", () => {
    expect(renderMetadataForFormat({ ...metadata, title: "  ", extra: "ignored" } as RenderMetadata, "wav"))
      .not.toHaveProperty("title");
    expect(renderMetadataForFormat({ ...metadata, extra: "ignored" } as RenderMetadata, "wav"))
      .not.toHaveProperty("extra");
  });
});
