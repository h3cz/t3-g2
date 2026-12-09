import { describe, expect, it } from 'vitest'
import { modelOffered, projectOn, SCRATCH } from './launch'

describe('projectOn', () => {
  const projects = [{ id: 'p-api' }, { id: 'p-web' }]
  it('keeps a project the machine has, and no project', () => {
    expect(projectOn('p-api', projects)).toBe('p-api')
    expect(projectOn(SCRATCH, projects)).toBe(SCRATCH)
  })
  it('starts with no project on a machine that lacks the saved one', () => {
    expect(projectOn('p-infra', projects)).toBe(SCRATCH)
  })
  it('keeps the saved project while the machine has not listed its projects yet', () => {
    expect(projectOn('p-infra', [])).toBe('p-infra')
  })
})

describe('modelOffered', () => {
  const config = { models: [{ instanceId: 'claude', provider: 'claude', slug: 'beta-model', name: 'beta-model' }], defaultModel: null, defaultRuntimeMode: null, defaultTheme: '', defaultAppearance: '' }
  it('is unknown without the machine config', () => {
    expect(modelOffered({ instanceId: 'claude', model: 'alpha-model' }, null)).toBeNull()
  })
  it('matches instance and model exactly', () => {
    expect(modelOffered({ instanceId: 'claude', model: 'beta-model' }, config)).toBe(true)
    expect(modelOffered({ instanceId: 'claude', model: 'alpha-model' }, config)).toBe(false)
    expect(modelOffered({ instanceId: 'codex', model: 'beta-model' }, config)).toBe(false)
  })
})
