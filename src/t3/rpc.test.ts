import { describe, expect, it } from 'vitest'
import { failureMessage, failureTag } from './rpc'

describe('reading a failed request', () => {
  it('names the server error type, as a T3 0.1.13 server sends it', () => {
    const scope = { _tag: 'Failure' as const, cause: [{ _tag: 'Fail', error: { _tag: 'EnvironmentAuthorizationError', message: 'The authenticated token is missing required scope: filesystem:read.' } }] }
    expect(failureTag(scope)).toBe('EnvironmentAuthorizationError')
    expect(failureMessage(scope)).toBe('The authenticated token is missing required scope: filesystem:read.')
    const missing = { _tag: 'Failure' as const, cause: [{ _tag: 'Fail', error: { _tag: 'AssetWorkspaceAssetNotFoundError' } }] }
    expect(failureTag(missing)).toBe('AssetWorkspaceAssetNotFoundError')
    const undecodable = { _tag: 'Failure' as const, cause: [{ _tag: 'Die', defect: 'Expected { readonly "_tag": "workspace-file", ... }' }] }
    expect(failureTag(undecodable)).toBe('Die')
    expect(failureMessage(undecodable)).toMatch(/^Expected/)
    expect(failureTag({ _tag: 'Failure', cause: [] })).toBe('Unknown')
  })
})
