import { productionLibrary } from "./productionJobs";

/** Keep the reference and its permission record out of project state and job history.
 * A packaged WebKit page on a custom scheme can lack SubtleCrypto.
 */
export async function voiceTextDigest(text: string): Promise<string> {
  if (text.length > 16384 || text.includes("\0")) throw Error("Invalid voice fingerprint input.");
  if (globalThis.crypto?.subtle) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  }
  const { sha256 } = await productionLibrary("speechCloneTextDigest", { text });
  if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw Error("Could not verify the local voice fingerprint.");
  }
  return sha256;
}
