import { backupAndroid, FolderBlocked } from './androidFolderJob'

function exchange(message: unknown) {
  return new Promise<string>(resolve => {
    self.onmessage = event => resolve(event.data)
    self.postMessage(message)
  })
}

self.onmessage = ({ data: { grant, snapshot, revision } }) => {
  void backupAndroid(grant, snapshot, revision,
    native => exchange({ native }),
    async persist => { if (await exchange({ persist }) !== 'committed') throw Error() })
    .then(() => self.postMessage({ done: true }))
    .catch(error => self.postMessage(error instanceof FolderBlocked
      ? { blocked: true, error: error.message }
      : { error: 'Folder unavailable · retry queued' }))
}
