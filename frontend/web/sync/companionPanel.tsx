import { services, type Provider, type Connection, deliveryStatus } from './companion'
import './companion.css'

export function ReceiptPanel({ info, headline }: {info:Connection; headline?:string}) {
  const status = deliveryStatus(info)
  if (!status) return null
  const receipt = info.delivery
  const verified = info.index && !info.pending && info.index.rows.some(r=>r.id === info.base)
  return <div className="cloud-receipt" aria-live="polite">
    {status !== headline && <p>{status}</p>}
    {receipt && receipt !== 'invalid' && receipt.space === info.index?.space &&
      <small>Last report · {new Date(receipt.time).toLocaleString()}<br/>
        {receipt.files} files · {(receipt.bytes / 1048576).toFixed(1)} MiB</small>}
    <small>{verified ? 'Local folder version · '+info.base!.slice(0,8) : 'Waiting for the local folder.'}</small>
  </div>
}

export function CompanionPanel({ provider, choose, mode, folder, disabled, showSetup }: {
  provider:Provider; choose?(next:Provider):void
  mode:'start'|'new'|'join'|'history'; folder?:string; disabled?:boolean; showSetup?:boolean
}) {
  const google = provider === 'google'
  const command = 'python3 tools/platform/sync.py '+provider+' --folder "PROJECT_FOLDER"'
  const setup = command+' --setup '+(google ?
    '--primary-workspace --standard-tier --client-json "CLIENT_JSON"' :
    '--bucket USER/NAME --confirm-private-free')
  return <div className="cloud-sync">
    {choose && <div role="group" aria-label="Personal storage" className="cloud-tabs">
      {(['google','huggingface'] as const).map(value=><button key={value} type="button"
        className={'action '+(provider === value ? 'primary' : 'secondary')} aria-pressed={provider === value}
        onClick={()=>choose(value)}>{services[value]}</button>)}
    </div>}
    {disabled && <p className="cloud-warning">Sync needs a computer for this optional folder method. For direct access, choose Google Drive & Hugging Face in the library.</p>}
    {mode === 'start' && <>
      <p className="cloud-intro">Studio saves an encrypted project to a local folder. Run the desktop companion on each computer to sync changes while it is open.</p>
      <p className="cloud-intro">{google ?
        'Use Drive as the primary workspace for this project. Setup needs your own Standard Tier desktop OAuth client. Already using Google Drive for desktop? Choose Synced folder in the library.' :
        'Use a dedicated private bucket in your personal free account. Check your remaining allowance and permission to store the project first.'}</p>
    </>}
    {mode === 'new' && <p>{services[provider]} · Choose a local folder outside other sync services. The next screen shows the desktop setup command.</p>}
    {mode === 'join' && <p>{services[provider]} · Download the project to an empty local folder using the companion, then select that folder below.</p>}
    {mode !== 'new' && <details key={mode+provider} open={mode === 'join' || (mode === 'history' && showSetup)}>
      <summary>{services[provider]} companion setup</summary>
      <p>On the computer running Studio, open a terminal at the root of the extracted sync package or OpenStudio source folder. Use a Python 3.12 virtual environment. Install once.</p>
      <code>python3 -m pip install -r tools/platform/sync-requirements.txt</code>
      {folder && <p className="cloud-name">Project folder · {folder}</p>}
      <p>Replace PROJECT_FOLDER with the full path to {mode === 'join' ? 'the empty destination' : 'the OpenStudio Sync subfolder'}.
        {google ? ' Replace CLIENT_JSON with the path to your Google desktop OAuth client file.' :
          ' Replace USER/NAME with your private bucket.'}</p>
      {mode === 'join' ? <>
        {google && <p>Use the same OAuth client. Replace FOLDER_ID with the Drive project folder ID.</p>}
        <code>{setup+' --join'+(google ? ' --drive-id FOLDER_ID' : '')}</code>
      </> : <>
        <p>For a new connection, wait for the local project to finish saving, then run setup once.</p>
        <code>{setup}</code>
      </>}
      <p>Enter the folder recovery code only at the private prompt.
        {google ? ' Sign in with your own account.' : ' Use the private prompts for your bucket token and access keys.'}
        {' '}The companion stores access in the OS credential vault. Keep all credentials out of commands and shared folders.</p>
      <p>Leave the companion running. After a restart, resume with</p>
      <code>{command}</code>
      <p>Optional automatic startup on macOS and Linux is explained in the companion’s login guide. Disable it before disconnecting.</p>
      <p>Disconnect folder stops Studio writes. To remove the companion connection, stop it with Ctrl+C, then run</p>
      <code>{command+' --disconnect'}</code>
      <p>Existing copies remain on both sides. Confirm delivery before switching devices.</p>
    </details>}
  </div>
}
