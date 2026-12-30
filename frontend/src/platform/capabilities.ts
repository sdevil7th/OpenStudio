/** Availability means the operation has a real handler. Permissions, project
 * validation, writer preparation and host acknowledgement still apply. */
export type Operation = 'open' | 'save' | 'playback' | 'capture' | 'peaks' | 'render'
export type Capabilities = Readonly<Record<Operation, boolean>>

export function requireCapability(host: Capabilities, operation: Operation) {
  if (!host[operation]) throw new Error('This device cannot perform ' + operation + ' in this session.')
}
