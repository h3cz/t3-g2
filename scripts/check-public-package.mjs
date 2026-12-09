#!/usr/bin/env node
// Fails if a public package could carry a private address: a tailnet host, a Tailscale (CGNAT) IP,
// a single-label host, or any origin outside the explicit allowlist below.
//
//   node scripts/check-public-package.mjs <manifest> <dir> <package.ehpk>
//
// .ehpk is an opaque container (no zip/deflate/zstd framing to unpack), so this scans every file the
// packer was handed (the manifest and every file under <dir>, hidden ones included) plus the raw
// bytes of the finished package. On failure it prints only counts and file names, never the
// addresses, so CI logs cannot leak what it found.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/** The only network origins a public manifest may whitelist. */
const ALLOWED_WHITELIST = ['https://*.ts.net', 'wss://*.ts.net']
/** Every scheme://host the public package may mention, lower-case. */
const ALLOWED_ORIGINS = new Set([
  'https://*.ts.net', // the manifest whitelist itself
  'wss://*.ts.net',
  'http://www.w3.org', // XML/SVG namespaces: identifiers, never fetched
  'https://www.w3.org',
  'demo://local', // the app's built-in demo server
])
/** Tailnet-looking hostnames the package may mention: the phone form's placeholder. */
const ALLOWED_TAILNET_HOSTS = new Set(['machine.your-tailnet.ts.net'])

const [manifestPath, dir, pkg] = process.argv.slice(2)
if (!manifestPath || !dir || !pkg) {
  console.error('usage: check-public-package.mjs <manifest> <dir> <package.ehpk>')
  process.exit(2)
}

const problems = { whitelist: 0, origin: 0, tailnet: 0, cgnat: 0, personal: 0 }
const badFiles = new Set()
const flag = (kind, file) => {
  problems[kind]++
  badFiles.add(file)
}

// 1. The manifest whitelist is exactly the public one, compared against this script, not app.json.
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const whitelist = manifest.permissions?.find(p => p.name === 'network')?.whitelist ?? []
const norm = list => [...new Set(list.map(s => String(s).toLowerCase()))].sort().join('\n')
if (norm(whitelist) !== norm(ALLOWED_WHITELIST)) flag('whitelist', relative('.', manifestPath))

// Personal values from any root env file (exists only on a developer machine, never in CI): none of
// their hosts may appear anywhere in the package, whatever form they take.
const personalHosts = new Set()
for (const f of readdirSync('.').filter(f => f.startsWith('.env'))) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = /^\s*VITE_T3_\w+\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    for (const value of m[1].replace(/^["']|["']$/g, '').split(',')) {
      const host = /^(?:[a-z][a-z0-9+.-]*:\/\/)?([^/:?#\s]+)/i.exec(value.trim())?.[1]?.toLowerCase()
      if (host && host.length > 2) personalHosts.add(host)
    }
  }
}

const URL_RE = /\b([a-z][a-z0-9+.-]*):\/\/([^\s/:?#"'`<>\\,)\]}]+)/gi
const TAILNET_RE = /(?<![a-z0-9-])(?:[a-z0-9-]+\.)+ts\.net(?![a-z0-9-])/gi
const IPV4_RE = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g

function scan(label, text) {
  const lower = text.toLowerCase()
  for (const m of lower.matchAll(URL_RE)) {
    if (!ALLOWED_ORIGINS.has(`${m[1]}://${m[2]}`)) flag('origin', label)
  }
  for (const m of lower.matchAll(TAILNET_RE)) {
    if (!ALLOWED_TAILNET_HOSTS.has(m[0])) flag('tailnet', label)
  }
  for (const m of lower.matchAll(IPV4_RE)) {
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a === 100 && b >= 64 && b <= 127) flag('cgnat', label) // 100.64.0.0/10, Tailscale's range
  }
  for (const host of personalHosts) if (lower.includes(host)) flag('personal', label)
}

const files = d => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]))
const inputs = [manifestPath, ...files(dir)]
for (const file of inputs) scan(relative('.', file), readFileSync(file).toString('latin1'))
if (!existsSync(pkg)) {
  console.error(`package not found: ${pkg}`)
  process.exit(1)
}
// Note: the raw .ehpk byte scan above cannot see inside the compressed package; the real gate is the dist/ + build/app.json scan.
scan(relative('.', pkg), readFileSync(pkg).toString('latin1'))

const total = Object.values(problems).reduce((a, b) => a + b, 0)
if (total) {
  console.error('Public package check FAILED (addresses withheld from this log):')
  for (const [kind, n] of Object.entries(problems)) if (n) console.error(`  ${kind}: ${n}`)
  console.error(`  in: ${[...badFiles].join(', ')}`)
  process.exit(1)
}
console.log(`public package check passed: ${inputs.length + 1} files scanned, ${personalHosts.size} personal host(s) checked`)
