import { readBundle, verify } from './static_release.mjs'

// Point local harnesses at the real build directory when the checkout uses
// an external build link. The release verifier still rejects symlinks.
export function verifyTestBundle(folder = process.env.OPENSTUDIO_QA_WEB_BUILD ?? 'frontend/dist-web') {
  return verify(readBundle(folder))
}
