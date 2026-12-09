import { Select } from 'even-toolkit/web/select'
import type { Fleet, FleetState } from '../../fleet'
import { APPEARANCES, CLOCKS, DENSITIES, LIST_FIELDS, type Appearance, type ClockFormat, type Density, type ListField } from '../../settings'
import { THEME_DEFS } from '../../themes'
import { followT3Note } from '../themeResolve'
import { Row, Section, ToggleRow } from '../ui'

const toggleField = (fields: ListField[], field: ListField, on: boolean): ListField[] =>
  LIST_FIELDS.map(f => f.value).filter(v => (v === field ? on : fields.includes(v)))

/** Colour swatch + name button for a single theme. */
function ThemeSwatch({ themeId, label, accentLight, accentDark, selected, mode, onClick }: {
  themeId: string
  label: string
  accentLight: string
  accentDark: string
  selected: boolean
  mode: 'light' | 'dark' | 'system'
  onClick: () => void
}) {
  // Resolve 'system' to light/dark via the OS preference so the swatch preview is accurate.
  const resolvedMode = mode === 'system'
    ? (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode
  const dark = resolvedMode === 'dark'
  const accent = dark ? accentDark : accentLight
  // For "follow-t3" we show a split swatch.
  const isFollow = themeId === 'follow-t3'
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Theme: ${label}`}
      onClick={onClick}
      className="group flex flex-col items-center gap-1 cursor-pointer p-1"
    >
      {/* Dim the decorative swatch only — labels must stay at full contrast. */}
      <span
        aria-hidden
        className={`block w-8 h-8 border-2 transition-opacity ${selected ? 'border-accent opacity-100' : 'border-text-dim opacity-50 group-hover:opacity-75'}`}
        style={isFollow
          ? { background: `linear-gradient(135deg, ${accentLight} 50%, ${accentDark} 50%)` }
          : { backgroundColor: accent }}
      />
      <span className={`text-[11px] leading-tight text-center ${selected ? 'text-text' : 'text-text-dim'}`}>
        {label}
      </span>
    </button>
  )
}

/** Horizontal scrollable row of theme swatches. */
function ThemePicker({ currentTheme, currentAppearance, onTheme }: {
  currentTheme: string
  currentAppearance: Appearance
  onTheme: (id: string) => void
}) {
  const mode = currentAppearance === 'system' ? 'system' : currentAppearance
  const swatchThemes = [
    ...THEME_DEFS.map(d => ({ id: d.id, label: d.label, accentLight: d.swatchLight, accentDark: d.swatchDark })),
    { id: 'follow-t3', label: 'Follow T3', accentLight: '#1b4ed8', accentDark: '#346bf1' },
  ]
  return (
    <div className="-mx-3 px-3 overflow-x-auto [scrollbar-width:none]">
      <div className="flex gap-2 py-2 w-max">
        {swatchThemes.map(t => (
          <ThemeSwatch
            key={t.id}
            themeId={t.id}
            label={t.label}
            accentLight={t.accentLight}
            accentDark={t.accentDark}
            selected={currentTheme === t.id}
            mode={mode}
            onClick={() => onTheme(t.id)}
          />
        ))}
      </div>
    </div>
  )
}

/** How the glasses look: how much fits, the clock, and what the thread list shows. */
export function DisplayTab({ fleet, state }: { fleet: Fleet; state: FleetState }) {
  const s = state.settings
  const t3Note = s.theme === 'follow-t3' ? followT3Note(state.serverTheme) : null
  return (
    <>
      <Section label="Phone appearance">
        <div className="px-1 pb-2">
          <ThemePicker
            currentTheme={s.theme}
            currentAppearance={s.appearance}
            onTheme={theme => void fleet.updateSettings({ theme })}
          />
          {t3Note && (
            <p
              role="status"
              aria-live="polite"
              className="mt-1 px-1 text-[13px] text-text-dim"
            >
              {t3Note}
            </p>
          )}
        </div>
        <Row label="Appearance">
          <Select
            value={s.appearance}
            options={APPEARANCES}
            onValueChange={appearance => void fleet.updateSettings({ appearance: appearance as Appearance })}
          />
        </Row>
      </Section>
      <Section label="Glasses display">
        <Row label="Density" hint="The glasses use one fixed font size, so this changes how much fits instead. Compact removes the gaps between chat messages.">
          <Select value={s.density} options={DENSITIES} onValueChange={density => void fleet.updateSettings({ density: density as Density })} />
        </Row>
        <Row label="Clock" hint="The time of day at the top right of the pages and of each thread.">
          <Select value={s.clock} options={CLOCKS} onValueChange={clock => void fleet.updateSettings({ clock: clock as ClockFormat })} />
        </Row>
      </Section>
      <Section label="Usage page" note={'Some accounts report a separate limit for one model, such as “Weekly · Fable”. Hiding them also leaves them out of the free-account counts, the dashboard and limit warnings.'}>
        <ToggleRow label="Show per-model limits" checked={s.perModelLimits} onChange={perModelLimits => void fleet.updateSettings({ perModelLimits })} />
      </Section>
      <Section label="Beside each thread in the list" note="Shown after the title, in this order, when there is room. Following what a thread is doing keeps a live connection open for the threads on screen.">
        {LIST_FIELDS.map(f => (
          <ToggleRow key={f.value} label={f.label} hint={f.hint} checked={s.listFields.includes(f.value)} onChange={on => void fleet.updateSettings({ listFields: toggleField(s.listFields, f.value, on) })} />
        ))}
      </Section>
    </>
  )
}
