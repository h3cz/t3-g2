import { assertAudible } from '../audio/wav'
import type { NewThreadSettings } from '../settings'
import type { Net } from '../net'
import { uploadAttachment } from './http'
import { rpc } from './rpc'
import type { Session } from './session'
import type { ServerConfig } from './serverConfig'

const uuid = () => crypto.randomUUID()

export const SCRATCH = 'scratch'

export class ReadOnlyError extends Error {
  constructor() {
    super('This pairing is read-only. Pair again with operate access.')
    this.name = 'ReadOnlyError'
  }
}

/**
 * Thrown when a send's destination (machine and pairing) changed while it was being prepared: the upload or
 * the message POST was not made with the old session.
 */
export class DestinationChangedError extends Error {
  constructor() {
    super('Photo and question discarded: its machine was removed or paired again.')
    this.name = 'DestinationChangedError'
  }
}

/** Says whether the destination a send was prepared for still holds. Checked right before each POST. */
export type StillValid = () => boolean

export const ensureValid = (stillValid?: StillValid) => {
  if (stillValid && !stillValid()) throw new DestinationChangedError()
}

export const canOperate = (session: Session) => session.scope.split(/\s+/).includes('orchestration:operate')

export interface Attachment {
  name: string
  mimeType: string
  bytes: Uint8Array
}

/** Image types T3 hands to the model as pictures. Anything else goes up as a plain file. */
export const IMAGE_TYPES = ['image/gif', 'image/jpeg', 'image/png', 'image/webp'] as const
/** T3's limit for one image. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

const isImage = (file: Attachment) => (IMAGE_TYPES as readonly string[]).includes(file.mimeType)

export async function uploadFile(net: Net, session: Session, file: Attachment, stillValid?: StillValid) {
  const type = isImage(file) ? 'image' : 'file'
  if (type === 'image' && file.bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('The photo is too large to send.')
  const upload = await rpc<{ attachmentId: string; relativeUrl: string }>(net, session, 'attachments.createUploadUrl', {
    type, name: file.name, mimeType: file.mimeType, sizeBytes: file.bytes.byteLength,
  })
  // Preparing the upload took a round trip: the phone may have unpaired or re-paired the machine meanwhile.
  ensureValid(stillValid)
  await uploadAttachment(net, session, upload.relativeUrl, file.bytes)
  return { type, id: upload.attachmentId, name: file.name, mimeType: file.mimeType, sizeBytes: file.bytes.byteLength }
}

/** Resolves "scratch" to the server's no-project workspace, creating it on first use. */
async function resolveProject(net: Net, session: Session, projectId: string): Promise<string> {
  if (projectId !== SCRATCH) return projectId
  return (await rpc<{ projectId: string }>(net, session, 'projects.ensureScratch', {})).projectId
}

/**
 * The project a new thread on this machine starts in. A project belongs to one machine: on a machine
 * that does not have the saved one, the thread starts with no project. While the machine's project
 * list is still empty (not loaded yet), the saved project is kept.
 */
export function projectOn(projectId: string, projects: ReadonlyArray<{ id: string }>): string {
  if (projectId === SCRATCH || !projects.length) return projectId
  return projects.some(p => p.id === projectId) ? projectId : SCRATCH
}

/** Whether this machine offers the saved model. Unknown (null) when its model list is not known. */
export function modelOffered(settings: Pick<NewThreadSettings, 'instanceId' | 'model'>, config: ServerConfig | null): boolean | null {
  if (!config) return null
  return config.models.some(m => m.instanceId === settings.instanceId && m.slug === settings.model)
}

export function pickModel(settings: NewThreadSettings, config: ServerConfig | null) {
  if (settings.instanceId && settings.model) return { instanceId: settings.instanceId, model: settings.model }
  if (config?.defaultModel) return config.defaultModel
  throw new Error('No model configured. Pick one in settings.')
}

export interface LaunchInput {
  settings: NewThreadSettings
  config: ServerConfig | null
  title: string
  text: string
  attachment?: Attachment
  /** A photo sent with the voice message (Snap & Ask). Goes before the voice in the message. */
  photo?: Attachment
  /** Checked right before each upload POST and before the launch POST; false discards the send. */
  stillValid?: StillValid
}

/** Starts a new thread using the saved defaults. Returns the new thread's id. */
export async function launchThread(net: Net, session: Session, input: LaunchInput): Promise<string> {
  if (!canOperate(session)) throw new ReadOnlyError()
  if (input.attachment?.mimeType.startsWith('audio/')) assertAudible(input.attachment.bytes)
  const modelSelection = pickModel(input.settings, input.config)
  const [projectId, photo, attachment] = await Promise.all([
    resolveProject(net, session, input.settings.projectId),
    input.photo ? uploadFile(net, session, input.photo, input.stillValid) : Promise.resolve(null),
    input.attachment ? uploadFile(net, session, input.attachment, input.stillValid) : Promise.resolve(null),
  ])
  ensureValid(input.stillValid)
  const result = await rpc<{ threadId: string }>(net, session, 'orchestration.launchThread', {
    commandId: uuid(),
    creationSource: 'mobile',
    threadId: uuid(),
    projectId,
    title: input.title,
    generateTitle: false,
    modelSelection,
    runtimeMode: input.settings.runtimeMode,
    interactionMode: 'default',
    workspaceStrategy: { type: 'root' },
    initialMessage: { messageId: uuid(), text: input.text, attachments: [photo, attachment].filter(a => a !== null) },
  })
  return result.threadId
}
