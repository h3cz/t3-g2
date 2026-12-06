/**
 * A stand-in for the Even app's native bridge, injected into the page by Playwright only.
 *
 * The SDK talks to the host through `window.flutter_inappwebview.callHandler('evenAppMessage', json)`
 * and receives host events through `window._listenEvenAppMessage(message)`. This fake answers the
 * calls the app makes, keeps local storage in memory, and records what each glasses text container
 * last showed so tests can read the glasses screen as text.
 */
export interface FakeGlasses {
  /** Every bridge call, in order: method name and its data. */
  calls: { method: string; data: unknown }[]
  /** The last content written to each text container, by container name (or id). */
  text: Record<string, string>
  /** Text container ids to names, from the last page layout. */
  names: Record<number, string>
  storage: Record<string, string>
  /** Image containers in the last page layout. */
  imageContainers: { containerID?: number; width?: number; height?: number; xPosition?: number; yPosition?: number }[]
  /** The glasses' own menu (tap, then hold) in the last page layout: item names. */
  menu: string[]
  /** Every picture pushed to the glasses: container, PNG size, and the PNG's own width and height. */
  images: { containerID?: number; bytes: number; width: number; height: number }[]
  /**
   * The phone camera behind `captureImageFromCamera`: 'photo' answers with a 2400 x 1800 JPEG (bigger
   * than the app sends, so the downscale shows), 'none' answers at once with nothing, like the simulator.
   */
  camera: 'photo' | 'none'
}

declare global {
  interface Window {
    __glasses: FakeGlasses
    flutter_inappwebview?: { callHandler(name: string, message: string): Promise<unknown> }
    _listenEvenAppMessage?: (message: unknown) => void
  }
}

/** Runs in the browser before any page script. Must be self-contained (it is serialized). */
export function installFakeBridge() {
  type TextObject = { containerID?: number; containerName?: string; content?: string }
  const g: FakeGlasses = { calls: [], text: {}, names: {}, storage: {}, imageContainers: [], images: [], menu: [], camera: 'photo' }
  window.__glasses = g
  const keyOf = (id: number | undefined, name?: string) => name ?? g.names[id ?? -1] ?? String(id)
  const layout = (data: { textObject?: TextObject[]; imageObject?: FakeGlasses['imageContainers']; menuObject?: { menuItems?: { itemName?: string }[] } }) => {
    g.imageContainers = data?.imageObject ?? []
    g.menu = (data?.menuObject?.menuItems ?? []).map(i => i.itemName ?? '')
    g.text = {}
    g.names = {}
    for (const t of data?.textObject ?? []) {
      if (t.containerID != null && t.containerName) g.names[t.containerID] = t.containerName
      g.text[keyOf(t.containerID, t.containerName)] = t.content ?? ''
    }
  }
  window.flutter_inappwebview = {
    async callHandler(_name: string, message: string) {
      const { method, data } = JSON.parse(message) as { method: string; data: Record<string, unknown> }
      g.calls.push({ method, data })
      switch (method) {
        case 'getLocalStorage': return g.storage[String(data.key)] ?? ''
        case 'setLocalStorage': g.storage[String(data.key)] = String(data.value ?? ''); return true
        case 'createStartUpPageContainer': layout(data); return 0
        case 'rebuildPageContainer': layout(data); return true
        case 'textContainerUpgrade': {
          const t = data as TextObject
          g.text[keyOf(t.containerID, t.containerName)] = t.content ?? ''
          return true
        }
        case 'updateImageRawData': {
          // The SDK sends the PNG as a list of byte values; read its size from the IHDR chunk.
          const bytes = (data.imageData ?? []) as number[]
          const u32 = (at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
          g.images.push({ containerID: data.containerID as number | undefined, bytes: bytes.length, width: u32(16), height: u32(20) })
          return 0
        }
        case 'captureImageFromCamera': {
          if (g.camera === 'none') return null
          const canvas = new OffscreenCanvas(2400, 1800)
          const ctx = canvas.getContext('2d')!
          ctx.fillStyle = '#284'
          ctx.fillRect(0, 0, 2400, 1800)
          ctx.fillStyle = '#fff'
          ctx.fillRect(300, 300, 1200, 600)
          const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })
          const bytes = new Uint8Array(await blob.arrayBuffer())
          let binary = ''
          for (const byte of bytes) binary += String.fromCharCode(byte)
          return { path: '/photos/fake.jpg', name: 'fake.jpg', mimeType: 'image/jpeg', size: bytes.length, base64: btoa(binary) }
        }
        case 'audioControl': return true
        case 'shutDownPageContainer': return true
        default: return null
      }
    },
  }
}
