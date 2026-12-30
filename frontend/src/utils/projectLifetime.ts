// Runtime identity, deliberately not persisted. Reopening the same project and
// track IDs must still invalidate work started in the previous document.
let epoch = 0, allocatedEpoch = 0, activation = 0;
let recoveryDocumentId = crypto.randomUUID().replace(/-/g, "");
export const getRecoveryDocumentId = () => recoveryDocumentId;
export const getProjectEpoch = () => epoch;
// A retained tab keeps its command lifetime, but every activation retires replies.
export const getProjectActivation = () => activation;
export const retireProjectActivation = () => ++activation;
export const advanceProjectEpoch = () => {
  recoveryDocumentId = crypto.randomUUID().replace(/-/g, "");
  savepoint = undefined;
  ++activation; epoch = ++allocatedEpoch; return epoch;
};
let editRevision = 0;
export const markProjectEdited = () => ++editRevision;
export const getProjectEditRevision = () => editRevision;
// Keep one comparison per live document. History entries must not capture a
// copy of the project or decide for themselves which version is on disk.
interface ProjectSavepoint { fingerprint: string; editRevision: number }
let savepoint: ProjectSavepoint | undefined;
export const getProjectSavepoint = () => savepoint;
export function setProjectSavepoint(fingerprint: string, revision = editRevision) {
  savepoint = {fingerprint, editRevision: revision};
}
export interface ProjectLifetime { epoch: number; recoveryDocumentId: string; editRevision: number; savepoint?: ProjectSavepoint }
export const createProjectLifetime = ():ProjectLifetime => ({epoch:++allocatedEpoch,recoveryDocumentId:crypto.randomUUID().replace(/-/g,""),editRevision:0});
export const captureProjectLifetime = (): ProjectLifetime => ({epoch,recoveryDocumentId,editRevision,savepoint});
export function activateProjectLifetime(owner: ProjectLifetime) {
  savepoint=owner.savepoint;
  epoch=owner.epoch; recoveryDocumentId=owner.recoveryDocumentId; editRevision=owner.editRevision; ++activation;
}

let saveTail: Promise<unknown> = Promise.resolve();
let pendingSaves = 0;
export const projectSaveIsBusy = () => pendingSaves > 0;
export function serializeProjectSave(save: () => Promise<boolean>): Promise<boolean> {
  const requestedActivation = activation; ++pendingSaves;
  const result = saveTail.then(() => requestedActivation === activation ? save() : false).finally(() => { --pendingSaves; });
  saveTail = result.catch(() => false);
  return result;
}
