// Only for a rehearsal voice created by the calling QA harness. Pass the
// reviewed metadata rather than an ID so changed records survive cleanup.
export function deleteVoiceFixture(library, reference) {
  if (!reference?.id || !reference.sha256 || !reference.label) throw Error("Missing voice fixture metadata.");
  return library("speechCloneDelete", {
    confirmed: true,
    referenceId: reference.id,
    referenceHash: reference.sha256,
    previousLabel: reference.label,
    transcriptRevision: reference.transcript?.revision ?? 0,
  });
}
