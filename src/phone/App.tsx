import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { StatusDot } from 'even-toolkit/web/status-dot'
import type { Fleet, FleetState } from '../fleet'
import { getThemeDef, resolveServerThemeId } from '../themes'
import { AlertsTab } from './tabs/AlertsTab'
import { DisplayTab } from './tabs/DisplayTab'
import { MachinesTab } from './tabs/MachinesTab'
import { PagesTab } from './tabs/PagesTab'
import { ThreadsTab } from './tabs/ThreadsTab'
import { VoiceTab } from './tabs/VoiceTab'
import { AboutLicences, REPO_URL, useScrollFocusedIntoView, type Toast } from './ui'
import { useSwipeTabs } from './swipe'

export { REPO_URL }

/** Resolve the effective theme id, handling 'follow-t3' by falling back to serverTheme. */
function resolveTheme(settings: FleetState['settings'], serverTheme: FleetState['serverTheme']): string {
  if (settings.theme === 'follow-t3') {
    return resolveServerThemeId(serverTheme?.theme ?? '')
  }
  return settings.theme
}

/** Resolve appearance → 'light' | 'dark', using system media query for 'system'. */
function resolveMode(appearance: FleetState['settings']['appearance'], serverTheme: FleetState['serverTheme'], effectiveTheme: string): 'light' | 'dark' {
  let mode = appearance
  if (mode === 'system' && effectiveTheme === 'follow-t3') {
    // Shouldn't happen (follow-t3 is resolved before here), but be safe
    mode = 'system'
  }
  if (mode === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  if (mode === 'dark') return 'dark'
  // For 'follow-t3' effective theme, the server may also specify an appearance.
  if (appearance === 'system' && serverTheme?.appearance === 'dark') return 'dark'
  if (appearance === 'system' && serverTheme?.appearance === 'light') return 'light'
  return 'light'
}

/** Apply data-theme / data-theme-mode to <html> and update meta[name=theme-color]. */
function applyTheme(settings: FleetState['settings'], serverTheme: FleetState['serverTheme']) {
  const themeId = resolveTheme(settings, serverTheme)
  const mode = resolveMode(settings.appearance, serverTheme, settings.theme)
  const html = document.documentElement
  html.setAttribute('data-theme', themeId)
  html.setAttribute('data-theme-mode', mode)
  // Update the browser chrome color to match the theme background.
  const def = getThemeDef(themeId)
  const bg = mode === 'dark' ? def.dark.bg : def.light.bg
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
}

const TABS = [
  { id: 'threads', label: 'Threads' },
  { id: 'pages', label: 'Pages' },
  { id: 'display', label: 'Display' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'voice', label: 'Voice' },
  { id: 'machines', label: 'Machines' },
] as const
type TabId = typeof TABS[number]['id']

const TAB_KEY = 't3g2.tab'
const readTab = (): TabId => {
  try {
    const saved = sessionStorage.getItem(TAB_KEY)
    return TABS.some(t => t.id === saved) ? (saved as TabId) : 'threads'
  } catch { return 'threads' }
}

function useFleet(fleet: Fleet): FleetState {
  return useSyncExternalStore(listener => fleet.subscribe(listener), () => fleet.state)
}

export function App({ fleet }: { fleet: Fleet }) {
  const state = useFleet(fleet)
  const prompt = useSyncExternalStore(listener => fleet.subscribePrompt(listener), () => fleet.phonePrompt)
  useScrollFocusedIntoView()

  // Apply theme tokens to <html> whenever settings or serverTheme change, and on OS dark-mode changes.
  useEffect(() => {
    applyTheme(state.settings, state.serverTheme)
    if (state.settings.appearance !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = () => applyTheme(state.settings, state.serverTheme)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [state.settings.theme, state.settings.appearance, state.serverTheme])

  const paired = state.machines.length > 0
  const [saved, setSaved] = useState<TabId>(readTab)
  // With nothing paired the only useful page is the one for pairing.
  const tab: TabId = paired ? saved : 'machines'
  const choose = (id: TabId) => {
    setSaved(id)
    try { sessionStorage.setItem(TAB_KEY, id) } catch { /* private mode */ }
    window.scrollTo({ top: 0 })
  }

  const [toast, setToast] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  // Swipe left/right to navigate tabs
  const mainRef = useRef<HTMLElement | null>(null)
  const tabBarRef = useRef<HTMLElement | null>(null)
  useSwipeTabs(mainRef, (direction) => {
    const idx = TABS.findIndex(t => t.id === tab)
    const next = TABS[idx + direction]
    if (next) choose(next.id)
  }, paired)
  // Keep the active tab scrolled into view in the tab bar after each change
  useEffect(() => {
    const btn = tabBarRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    btn?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
  }, [tab])

  const live = state.machines.filter(m => m.link === 'live').length
  const status = !paired ? 'Not connected' : live === state.machines.length ? 'Connected' : live ? `${live} of ${state.machines.length} connected` : 'Offline'

  return (
    <div className="min-h-screen bg-bg max-w-xl mx-auto">
      <div className="sticky top-0 z-40 bg-bg px-3 pt-4">
        <header className="flex items-center justify-between px-1">
          <h1 className="text-[24px] tracking-[-0.72px] font-normal m-0">T3 Code</h1>
          <span className="flex items-center gap-2 text-[13px] text-text-dim">
            <StatusDot connected={paired && live === state.machines.length} />
            {state.phase === 'loading' ? 'Starting…' : status}
          </span>
        </header>
        {paired && (
          <nav ref={tabBarRef} role="tablist" aria-label="Settings" className="mt-3 -mx-3 px-3 flex gap-3 overflow-x-auto border-b border-border [scrollbar-width:none]">
            {TABS.map(t => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => choose(t.id)}
                className={`shrink-0 pb-2 pt-1 text-[13px] border-b-2 -mb-px cursor-pointer ${tab === t.id ? 'border-accent text-text' : 'border-transparent text-text-dim'}`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        )}
      </div>

      <main ref={mainRef} className="px-3">
        {toast && (
          <div role="status" className={`fixed inset-x-3 bottom-4 z-50 mx-auto max-w-xl px-4 py-3 text-[15px] shadow-lg ${toast.ok ? 'bg-accent text-text-highlight' : 'bg-negative text-text-highlight'}`}>{toast.text}</div>
        )}
        {prompt && <p role="status" data-testid="phone-prompt" className="mt-4 bg-accent px-4 py-3 text-[15px] text-text-highlight">{prompt}</p>}
        {state.notice && <p className="mt-4 bg-negative-alpha px-4 py-3 text-[13px] text-negative">{state.notice}</p>}

        {tab === 'threads' && <ThreadsTab fleet={fleet} state={state} onToast={setToast} />}
        {tab === 'pages' && <PagesTab fleet={fleet} state={state} onToast={setToast} />}
        {tab === 'display' && <DisplayTab fleet={fleet} state={state} />}
        {tab === 'alerts' && <AlertsTab fleet={fleet} state={state} />}
        {tab === 'voice' && <VoiceTab fleet={fleet} state={state} />}
        {tab === 'machines' && <MachinesTab fleet={fleet} state={state} />}

        {/* Always-present space so the last fields can scroll up above the keyboard, and a way to help. */}
        <footer className="mt-12 pb-[60vh] px-1 text-[13px] text-text-dim">
          <p className="m-0">Source: <a href={REPO_URL} target="_blank" rel="noreferrer" className="text-text underline break-all">{REPO_URL.replace(/^\w+:\/\//, '')}</a></p>
          <AboutLicences />
        </footer>
      </main>
    </div>
  )
}
