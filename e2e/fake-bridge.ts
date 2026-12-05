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
  const g: FakeGlasses = { calls: [], text: {}, names: {}, storage: {} }
  window.__glasses = g
  const keyOf = (id: number | undefined, name?: string) => name ?? g.names[id ?? -1] ?? String(id)
  const layout = (data: { textObject?: TextObject[] }) => {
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
        case 'updateImageRawData': return 0
        case 'audioControl': return true
        case 'shutDownPageContainer': return true
        default: return null
      }
    },
  }
}
