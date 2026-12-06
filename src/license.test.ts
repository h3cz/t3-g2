import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** public/LICENSE.txt is copied into dist/ by Vite, and so into the .ehpk: the MIT notice ships with the app. */
describe('public/LICENSE.txt', () => {
  const shipped = readFileSync('public/LICENSE.txt', 'utf8')

  it('carries the MIT LICENSE word for word', () => {
    expect(shipped).toContain(readFileSync('LICENSE', 'utf8').trimEnd())
    expect(shipped).toContain('Permission is hereby granted, free of charge')
    expect(shipped).toContain('Copyright (c) 2026 Raj Sharma')
  })

  it('carries the NOTICE, with its links written without a scheme', () => {
    const notice = readFileSync('NOTICE', 'utf8').replace(/\bhttps?:\/\//g, '').trimEnd()
    expect(shipped).toContain(notice)
  })

  it('names no scheme://host, which the store review and the public package check would reject', () => {
    expect(shipped).not.toMatch(/[a-z][a-z0-9+.-]*:\/\//i)
  })
})
