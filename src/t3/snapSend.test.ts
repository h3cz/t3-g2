import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pcm16ToWav } from '../audio/wav'
import { DEFAULT_SETTINGS } from '../settings'
import type { Net } from '../net'
import { DestinationChangedError, launchThread, MAX_IMAGE_BYTES } from './launch'
import { sendVoiceMessage } from './send'

/** The server's RPC and the upload POST, recorded: the payloads are what T3 receives. */
const rpcCall = vi.fn()
vi.mock('./rpc', async original => ({ ...(await original<typeof import('./rpc')>()), rpc: (...args: unknown[]) => rpcCall(...args) }))
const uploads = vi.fn()
vi.mock('./http', async original => ({ ...(await original<typeof import('./http')>()), uploadAttachment: (...args: unknown[]) => uploads(...args) }))

const net = {} as Net
const session = { origin: 'https://box.example', accessToken: 't', expiresAt: Number.MAX_SAFE_INTEGER, scope: 'orchestration:operate' }
const speech = () => {
  const pcm = new Uint8Array(32_000)
  const view = new DataView(pcm.buffer)
  for (let i = 0; i < pcm.length / 2; i++) view.setInt16(i * 2, Math.round(8000 * Math.sin(i / 8)), true)
  return pcm16ToWav(pcm)
}
const photo = { name: 'photo.jpg', mimeType: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) }

beforeEach(() => {
  rpcCall.mockReset()
  uploads.mockReset()
  let n = 0
  rpcCall.mockImplementation(async (_net, _session, tag: string, payload: Record<string, unknown>) => {
    if (tag === 'attachments.createUploadUrl') return { attachmentId: `att-${++n}-${payload.type}`, relativeUrl: `/api/attachments/${n}` }
    if (tag === 'projects.ensureScratch') return { projectId: 'scratch-1' }
    if (tag === 'orchestration.launchThread') return { threadId: String(payload.threadId) }
    return {}
  })
})

const calls = (tag: string) => rpcCall.mock.calls.filter(c => c[2] === tag).map(c => c[3] as Record<string, unknown>)

describe('Snap & Ask on the wire', () => {
  it('a reply carries the photo as an image attachment and the voice as a file, in one message', async () => {
    await sendVoiceMessage(net, session, { id: 't1', status: 'idle' }, speech(), 'prompt', photo)
    const created = calls('attachments.createUploadUrl')
    expect(created).toEqual(expect.arrayContaining([
      { type: 'image', name: 'photo.jpg', mimeType: 'image/jpeg', sizeBytes: 4 },
      expect.objectContaining({ type: 'file', mimeType: 'audio/wav' }),
    ]))
    expect(uploads).toHaveBeenCalledTimes(2)
    const [dispatch] = calls('orchestration.dispatchCommand')
    const attachments = dispatch.attachments as Array<{ type: string; mimeType: string }>
    expect(attachments.map(a => [a.type, a.mimeType])).toEqual([['image', 'image/jpeg'], ['file', 'audio/wav']])
    expect(dispatch.threadId).toBe('t1')
  })

  it('a voice message without a photo is unchanged: one file attachment', async () => {
    await sendVoiceMessage(net, session, { id: 't1', status: 'idle' }, speech(), 'prompt')
    const [dispatch] = calls('orchestration.dispatchCommand')
    expect((dispatch.attachments as Array<{ type: string }>).map(a => a.type)).toEqual(['file'])
  })

  it('a new thread starts with the photo and the voice in its first message', async () => {
    await launchThread(net, session, {
      settings: { ...DEFAULT_SETTINGS, instanceId: 'claude', model: 'm' }, config: null, title: 'Glasses', text: 'hi',
      attachment: { name: 'v.wav', mimeType: 'audio/wav', bytes: speech() }, photo,
    })
    const [launch] = calls('orchestration.launchThread')
    const message = launch.initialMessage as { attachments: Array<{ type: string; mimeType: string }> }
    expect(message.attachments.map(a => [a.type, a.mimeType])).toEqual([['image', 'image/jpeg'], ['file', 'audio/wav']])
  })

  it('an image over T3\'s limit is refused before anything is uploaded', async () => {
    const huge = { ...photo, bytes: new Uint8Array(MAX_IMAGE_BYTES + 1) }
    await expect(sendVoiceMessage(net, session, { id: 't1', status: 'idle' }, speech(), 'prompt', huge)).rejects.toThrow('too large')
    expect(calls('orchestration.dispatchCommand')).toHaveLength(0)
  })

  /** The pairing is still valid until the first upload URL has been created, then the phone unpairs. */
  const unpairDuringPreparation = () => {
    let valid = true
    const base = rpcCall.getMockImplementation()!
    rpcCall.mockImplementation(async (...args: unknown[]) => {
      const result = await base(...args)
      if (args[2] === 'attachments.createUploadUrl') valid = false
      return result
    })
    return () => valid
  }

  it('a reply is not uploaded or sent with the old session if the machine is unpaired while the upload is prepared', async () => {
    const stillValid = unpairDuringPreparation()
    await expect(sendVoiceMessage(net, session, { id: 't1', status: 'idle' }, speech(), 'prompt', photo, undefined, stillValid))
      .rejects.toBeInstanceOf(DestinationChangedError)
    expect(uploads).not.toHaveBeenCalled()
    expect(calls('orchestration.dispatchCommand')).toHaveLength(0)
  })

  it('a new thread is not uploaded or launched with the old session if the machine is unpaired while the upload is prepared', async () => {
    const stillValid = unpairDuringPreparation()
    await expect(launchThread(net, session, {
      settings: { ...DEFAULT_SETTINGS, instanceId: 'claude', model: 'm' }, config: null, title: 'Glasses', text: 'hi',
      attachment: { name: 'v.wav', mimeType: 'audio/wav', bytes: speech() }, photo, stillValid,
    })).rejects.toBeInstanceOf(DestinationChangedError)
    expect(uploads).not.toHaveBeenCalled()
    expect(calls('orchestration.launchThread')).toHaveLength(0)
  })

  it('a re-pair after the uploads but before the send POST stops the send', async () => {
    let valid = true
    uploads.mockImplementation(async () => { valid = false })
    await expect(sendVoiceMessage(net, session, { id: 't1', status: 'idle' }, speech(), 'prompt', photo, undefined, () => valid))
      .rejects.toBeInstanceOf(DestinationChangedError)
    expect(calls('orchestration.dispatchCommand')).toHaveLength(0)
  })
})
