import { describe, expect, mock, test } from 'claude-code/testing'

// Windows makes /w X:\w: compare paths without drive and backslashes
const norm = (p: unknown) => String(p).split(String.fromCharCode(92)).join('/').replace(/^[A-Za-z]:/, '')

const boot = async ($: any, on: any, files: Record<string, string>, writes: Record<string, number>, locked: string[] = [], blind: string[] = [], reads: Record<string, number> = {}) => {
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
  // blind: even the question whether it is there fails
  on('fs.exists', (_$: any, e: any) => (blind.includes(norm(e.path)) ? { deny: 'none' } : { value: norm(e.path) in files }))
  // locked: there, but reading is refused
  on('fs.read', (_$: any, e: any) => {
    // reads: how often each file was asked for
    reads[norm(e.path)] = (reads[norm(e.path)] ?? 0) + 1
    return norm(e.path) in files && !locked.includes(norm(e.path)) ? { value: files[norm(e.path)] } : { deny: 'none' }
  })
  on('fs.write', (_$: any, e: any) => {
    files[norm(e.path)] = e.text
    return { value: undefined }
  })
  on('fs.list', (_$: any, e: any) => {
    const dir = norm(e.path).replace(/\/$/, '') + '/'
    // direct children only, a folder once: as the real listing gives them
    const below = Object.keys(files).filter(p => p.startsWith(dir)).map(p => p.slice(dir.length).split('/'))
    const names = [...new Set(below.map(parts => parts[0] as string))]
    return { value: names.map(name => ({ name, kind: below.some(parts => parts[0] === name && parts.length > 1) ? 'dir' : 'file' })) }
  })
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }))
  on('turn.complete', () => ({ text: '' }))
  on('command.run', () => ({ text: 'NOBODY' }))
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/w' })
  return held
}

const EMPTY_EDGES = JSON.stringify({ schema: 1, generator: 'edges.mjs 0.5.0', commit: null, isDirty: false, lang: 'en', features: [], edges: [], unassigned: [], doubled: [] })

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

  test('edges.json beside the INDEX is read: the map names it as its source', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n| Beta | second | [beta.md](./beta.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
      '/w/docs/blueprints/beta.md': '# Beta\n',
      '/w/docs/blueprints/edges.json': JSON.stringify({
        schema: 1,
        generator: 'edges.mjs 0.5.0',
        commit: null,
        isDirty: false,
        lang: 'en',
        features: [],
        edges: [{ from: 'alpha', to: 'beta', kinds: ['build'], via: [], proof: 'package.json' }],
        unassigned: [],
        doubled: [],
      }),
    }
    const held = await boot($, on, files, {})
    const map = held.get('map') as any
    expect(map.source).toBe('json')
    expect(map.features.map((f: any) => f.slug)).toEqual(['alpha', 'beta'])
    expect(map.features[0].deps).toEqual(['beta'])
    expect(map.edges).toEqual([{ from: 'alpha', to: 'beta', kinds: ['build'], via: [], proof: 'package.json', isVerified: true }])
  })

  test('an edges.json that is there but cannot be read is named: the map does not pretend it was never written', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
      '/w/docs/blueprints/edges.json': EMPTY_EDGES,
    }
    const held = await boot($, on, files, {}, ['/w/docs/blueprints/edges.json'])
    const map = held.get('map') as any
    expect(map.source).toBe('mermaid')
    expect(map.note).toBe('unreadable')
  })

  test('when even the question "is it there" fails, the file counts as unreadable, not as missing', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
    }
    const path = '/w/docs/blueprints/edges.json'
    const held = await boot($, on, files, {}, [path], [path])
    expect((held.get('map') as any).note).toBe('unreadable')
  })

  test('… also when a read after the failed question would have worked', async ($: any, on: any) => {
    const path = '/w/docs/blueprints/edges.json'
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
      [path]: EMPTY_EDGES,
    }
    const held = await boot($, on, files, {}, [], [path])
    const map = held.get('map') as any
    expect(map.source).toBe('mermaid')
    expect(map.note).toBe('unreadable')
  })

  test('a blueprint without edges.json has nothing to name', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
    }
    const held = await boot($, on, files, {})
    const map = held.get('map') as any
    expect(map.source).toBe('mermaid')
    expect(map.note).toBe(null)
  })

  test('map.html beside the INDEX is noticed; /codebase-map share prepares a prompt the mapper hint recognises', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
    }
    let filled = ''
    on('prompt.fill', (_$: any, e: any) => {
      filled = e.text
      return { isFilled: true }
    })
    const held = await boot($, on, files, {})
    expect((held.get('map') as any).hasPage).toBe(false)
    files['/w/docs/blueprints/map.html'] = '<!doctype html>'
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.turn.complete({ turnId: 't1', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' })
    expect((held.get('map') as any).hasPage).toBe(true)
    await $.command.run({ command: 'codebase-map', args: 'share' })
    expect(filled).toMatch(/blueprint/i)
    expect(filled).toMatch(/artefakt|artifact/i)
  })

  // Found on a real repo: the folder was "Docs/blueprints". A file system that tells case apart has no docs/blueprints.
  test('a blueprint under "Docs/blueprints" is found, with its edges and its page', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/Docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/Docs/blueprints/alpha.md': '# Alpha\n',
      '/w/Docs/blueprints/edges.json': EMPTY_EDGES,
      '/w/Docs/blueprints/map.html': '<!doctype html>',
    }
    const held = await boot($, on, files, {})
    const map = held.get('map') as any
    expect(map?.features?.map((f: any) => f.slug)).toEqual(['alpha'])
    expect(map.hasPage).toBe(true)
    // the edges came from the file beside the INDEX, not from a fallback
    expect(map.source).toBe('json')
    // the folder as it was found: a path built from it exists on a file system that tells case apart
    expect(map.dir).toBe('Docs/blueprints')
    expect(`/w/${map.dir}/${map.features[0].slug}.md` in files).toBe(true)
  })

  test('the map names its folder: docs/blueprints in the usual case', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
    }
    const held = await boot($, on, files, {})
    expect((held.get('map') as any).dir).toBe('docs/blueprints')
  })

  test('an index named "index.md" is found too, and is not taken for a feature', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/index.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
    }
    const reads: Record<string, number> = {}
    const held = await boot($, on, files, {}, [], [], reads)
    expect((held.get('map') as any)?.features?.map((f: any) => f.slug)).toEqual(['alpha'])
    // read once, as the index: not a second time as a feature file
    expect(reads['/w/docs/blueprints/index.md']).toBe(1)
    expect(reads['/w/docs/blueprints/alpha.md']).toBe(1)
  })

  // A slug is a file name. A path built from the folder and "../../secret" would leave the blueprint folder.
  test('a row whose link is a path and not a file name is not a feature', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': [
        '| Feature | What | File |',
        '|---|---|---|',
        '| Alpha | first | [alpha.md](./alpha.md) |',
        '| Out | leaves the folder | [x](./../../secret.md) |',
        '| Sub | in a subfolder | [y](./sub/y.md) |',
        '| Dot | starts with a dot | [z](./.hidden.md) |',
        '| Beta.v2 | dots and dashes inside are fine | [b](./beta.v2-x_1.md) |',
        '',
      ].join('\n'),
      '/w/docs/blueprints/alpha.md': '# Alpha\n',
    }
    const held = await boot($, on, files, {})
    expect((held.get('map') as any).features.map((f: any) => f.slug)).toEqual(['alpha', 'beta.v2-x_1'])
  })

  test('a map an earlier version stored without its folder is written again with it', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/Docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/Docs/blueprints/alpha.md': '# Alpha\n',
    }
    const writes: Record<string, number> = {}
    const held = await boot($, on, files, writes)
    // the stored map as an earlier version left it: the same in everything, only without the folder
    const { dir, ...old } = held.get('map') as any
    expect(dir).toBe('Docs/blueprints')
    held.set('map', old)
    const before = writes.map ?? 0
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.turn.complete({ turnId: 't1', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer' })
    // the missing folder alone is a difference: the map is written again, with it
    expect(writes.map).toBeGreaterThan(before)
    expect((held.get('map') as any).dir).toBe('Docs/blueprints')
    expect({ ...(held.get('map') as any), dir: undefined }).toEqual({ ...old, dir: undefined })
  })

  test('INDEX.md and a feature file index.md side by side: the feature keeps its files', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Index | search index | [index.md](./index.md) |\n',
      '/w/docs/blueprints/index.md': '# Index\n\n## Files\n\n- `src/index/build.ts`\n',
    }
    const held = await boot($, on, files, {})
    expect((held.get('map') as any)?.features?.map((f: any) => [f.slug, f.files])).toEqual([['index', ['src/index/build.ts']]])
  })

  test('two folders that differ only in case: the exact name wins, a wrong guess is not made', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/Docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
      '/w/DOCS/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Beta | second | [beta.md](./beta.md) |\n',
    }
    const held = await boot($, on, files, {})
    expect(held.get('map') ?? null).toBe(null)
  })

  test('… and when one of them is spelled exactly docs/blueprints, that one is the map', async ($: any, on: any) => {
    const files: Record<string, string> = {
      '/w/DOCS/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Beta | second | [beta.md](./beta.md) |\n',
      '/w/docs/blueprints/INDEX.md': '| Feature | What | File |\n|---|---|---|\n| Alpha | first | [alpha.md](./alpha.md) |\n',
    }
    const held = await boot($, on, files, {})
    const map = held.get('map') as any
    expect(map.features.map((f: any) => f.slug)).toEqual(['alpha'])
    expect(map.dir).toBe('docs/blueprints')
  })

  test('/codebase-map answers with its usage for an unknown argument', async ($: any, on: any) => {
    await boot($, on, {}, {})
    const r = await $.command.run({ command: 'codebase-map', args: 'nonsense' })
    expect(r.text).toMatch(/codebase-map/)
  })
})
