// The provider owns file IDs, validated credential use and provider-specific quota checks.
export type Token = (renew?:boolean) => Promise<string>
export type Destination = { owner:string; id:string; label:string }
export type Entry = { size:number; version:string }
export interface Remote {
  inspect(): Promise<void> // validate destination still private, writable, eligible and same owner
  list(): Promise<Map<string,Entry>> // relative filenames, marker+chunks+revisions only
  read(name:string,entry:Entry): Promise<Blob>
  // A provider may prove that a newer metadata version has the exact pinned bytes.
  revalidate?(name:string,previous:Entry,current:Entry): Promise<boolean>
  // Never overwrite. A provider that performs a complete post-write list
  // may return it so the caller can verify the bytes against that exact view.
  create(name:string,bytes:Blob): Promise<void | Map<string,Entry>>
  // Optional, reversible removal by stable object identity. Never path deletion.
  trash?(name:string,expected:Entry): Promise<void>
}
export interface ProviderAPI {
  identity?(): Promise<string> // provider-stable account ID, even in an empty library
  discover(): Promise<Destination[]>
  reserve?(): Promise<Destination> // persist this opaque reservation before creating the project
  create(reserved?:Destination): Promise<Destination>
  open(destination:Destination): Remote
}
export class Pause extends Error {} // user action needed, do not keep retrying
export class Reconnect extends Pause {} // auth revoked or no access
export class Retry extends Error {
  constructor(message:string, readonly delayMs=60000) { super(message) }
}
