import { describe, expect, mock, test } from 'claude-code/testing'

// Windows makes /w X:\w: compare paths without drive and backslashes
const norm = (p: unknown) => String(p).split(String.fromCharCode(92)).join('/').replace(/^[A-Za-z]:/, '')

const boot = async ($: any, on: any, files: Record<string, string>, writes: Record<string, number>) => {
  mock.clock(on)
  mock.store(on)
  const held = new Map<string, unknown>()
  on('state.get', (_$: any, e: any) => ({ value: { value: held.get(e.key), version: writes[e.key] ?? 0 } }))
  on('state.set', (_$: any, e: any) => {
    held.set(e.key, e.value)
    writes[e.key] = (writes[e.key] ?? 0) + 1
    return { value: { isSet: true, version: writes[e.key] } }
  })
  on('session.id', () => ({ value: 's' }))
  on('session.start', (_$: any, e: any) => ({ sessionId: 's', cwd: e.cwd }))
  on('command.register', (_$: any, e: any) => ({ value: { command: e.name } }))
  on('env.get', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: false } }))
  on('session.cwd', () => ({ value: '/w' }))
  on('session.root', () => ({ value: '/w' }))
  on('fs.exists', (_$: any, e: any) => ({ value: norm(e.path) in files }))
  on('fs.read', (_$: any, e: any) => (norm(e.path) in files ? { value: files[norm(e.path)] } : { deny: 'none' }))
  on('fs.write', (_$: any, e: any) => {
    files[norm(e.path)] = e.text
    return { value: undefined }
  })
  on('fs.list', (_$: any, e: any) => {
    const dir = norm(e.path).replace(/\/$/, '') + '/'
    return { value: Object.keys(files).filter(p => p.startsWith(dir)).map(p => ({ name: p.slice(dir.length), kind: 'file' })) }
  })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }))
  on('turn.complete', () => ({ text: '' }))
  on('command.run', () => ({ text: 'NOBODY' }))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/w' })
  return held
}

describe('Codebase Map', () => {
  // Every state write redraws the pane, and the desktop then reloads the graph's frame: a flash.
  test('an unchanged map is not written again (no redraw, no flicker)', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '# Codebase blueprint\n\n| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n\nThe first feature.\n',
    }
    const writes: Record<string, number> = {}
    const held = await boot($, on, files, writes)
    expect((held.get('map') as any)?.features?.map((f: any) => f.slug)).toEqual(['alpha'])
    const first = writes.map ?? 0
    // a shell command marks the map dirty, the end of the turn reads it again: same content
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.turn.complete({ turnId: 't1', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' })
    expect(writes.map).toBe(first)
    // a real change is written
    files['/w/docs/blueprints/INDEX.md'] = files['/w/docs/blueprints/INDEX.md']!.replace('| first |', '| the first, renamed |')
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.turn.complete({ turnId: 't2', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' })
    expect(writes.map).toBeGreaterThan(first)
  })

  test('/codebase-map answers with its usage for an unknown argument', async ($: any, on: any) => {
    await boot($, on, {}, {})
    const r = await $.command.run({ command: 'codebase-map', args: 'nonsense' })
    expect(r.text).toMatch(/codebase-map/)
  })
})
