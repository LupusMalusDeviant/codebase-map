import { describe, expect, test } from 'claude-code/testing'

import { buildMap, parseEdgesFile } from '../hooks/blueprint'
import { MAX_COLS, layers, renderSvg } from '../hooks/svg'

const INDEX = [
  '# Codebase-Blueprint',
  '',
  '**Stand (Commit):** abc1234',
  '',
  '## Features',
  '',
  '| Feature | Kurzbeschreibung | Blueprint |',
  '|---|---|---|',
  '| Bestellung | nimmt an | [bestellung.md](./bestellung.md) |',
  '| Lager | führt Bestand | [lager.md](./lager.md) |',
  '| Protokoll | Audit-Log | [protokoll.md](./protokoll.md) |',
  '| Versand | liefert aus | [versand.md](./versand.md) |',
  '',
  '## Zuordnung',
  '',
  '| Feature | Pfade | Rolle |',
  '|---|---|---|',
  '| [Bestellung](./bestellung.md) | `src/order/**` | fach |',
  '',
  '## Kanten (geprüft)',
  '',
  '```mermaid',
  'graph LR',
  '    bestellung["Bestellung"]',
  '    lager["Lager"]',
  '    bestellung --> lager',
  '```',
  '',
].join('\n')

const FEATURES = {
  bestellung: '# Bestellung\n\n### Intern\n\n- [Versand](./versand.md)\n- [Lager](./lager.md)\n',
  lager: '# Lager\n',
  protokoll: '# Protokoll\n',
  versand: '# Versand\n',
}

const edgesJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    schema: 1,
    generator: 'edges.mjs 0.5.0',
    commit: 'abc1234def',
    isDirty: false,
    lang: 'de',
    features: [
      { slug: 'bestellung', name: 'Bestellung', summary: 'nimmt an', role: 'domain', globs: ['src/order/**', 'src/cart/**'], fileCount: 2 },
      { slug: 'protokoll', name: 'Protokoll', summary: 'Audit-Log', role: 'cross', globs: ['src/audit/**'], fileCount: 1 },
    ],
    edges: [
      { from: 'bestellung', to: 'lager', kinds: ['runtime', 'http'], via: ['IStock'], proof: 'src/order/place.ts:3' },
      { from: 'bestellung', to: 'protokoll', kinds: ['cross'], via: ['TrailWriter'], proof: 'src/order/place.ts:4' },
      { from: 'bestellung', to: 'gibt-es-nicht', kinds: ['type'], via: [], proof: 'x.ts:1' },
      { from: 'lager', to: 'lager', kinds: ['type'], via: [], proof: 'x.ts:2' },
    ],
    unassigned: [],
    doubled: [],
    ...over,
  })

describe('edges.json in the map', () => {
  test('without edges.json the map is the old one: Mermaid edges, then the links of the feature files', () => {
    const map = buildMap(INDEX, FEATURES)
    expect(map.source).toBe('mermaid')
    expect(map.note).toBe(null)
    expect(map.features.map(f => f.slug)).toEqual(['bestellung', 'lager', 'protokoll', 'versand'])
    expect(map.features[0]?.deps).toEqual(['lager', 'versand'])
    expect(map.features[0]?.globs).toEqual(['src/order/**'])
    expect(map.features.every(f => f.role === 'domain')).toBe(true)
    expect(map.edges.every(e => !e.isVerified && e.kinds.length === 0)).toBe(true)
  })

  test('with edges.json: kinds, via and proof; unknown slugs and self edges are passed over', () => {
    const map = buildMap(INDEX, FEATURES, edgesJson())
    expect(map.source).toBe('json')
    expect(map.note).toBe(null)
    expect(map.edges.filter(e => e.isVerified)).toEqual([
      { from: 'bestellung', to: 'lager', kinds: ['runtime', 'http'], via: ['IStock'], proof: 'src/order/place.ts:3', isVerified: true },
      { from: 'bestellung', to: 'protokoll', kinds: ['cross'], via: ['TrailWriter'], proof: 'src/order/place.ts:4', isVerified: true },
    ])
    // the link in the feature file stays an edge, unverified; the one edges.json already has is not doubled
    expect(map.edges.filter(e => !e.isVerified)).toEqual([
      { from: 'bestellung', to: 'versand', kinds: [], via: [], proof: null, isVerified: false },
    ])
    // deps: what is drawn, so without the cross-cutting edge
    expect(map.features[0]?.deps).toEqual(['lager', 'versand'])
    expect(map.features[0]?.globs).toEqual(['src/order/**', 'src/cart/**'])
    expect(map.features[2]?.role).toBe('cross')
    expect(map.features[1]?.role).toBe('domain')
  })

  test('a broken edges.json or an unknown schema falls back to Mermaid and says so', () => {
    for (const text of ['{ not json', edgesJson({ schema: 2 }), '[]', 'null']) {
      const map = buildMap(INDEX, FEATURES, text)
      expect(map.source).toBe('mermaid')
      expect(map.note).toBe('unreadable')
      expect(map.features[0]?.deps).toEqual(['lager', 'versand'])
    }
  })

  test('a commit other than the stamp in the INDEX is named', () => {
    expect(buildMap(INDEX, FEATURES, edgesJson({ commit: 'fff0000' })).note).toBe('other-stand')
    expect(buildMap(INDEX, FEATURES, edgesJson({ commit: null })).note).toBe(null)
  })

  test('skewed entries fall out, the rest counts', () => {
    const file = parseEdgesFile(edgesJson({ edges: [{ from: 'a', to: 'b', kinds: ['type', 'nonsense', 7], via: 'x', proof: 3 }, 'x', null, { from: 1 }] }))
    expect(file?.edges).toEqual([{ from: 'a', to: 'b', kinds: ['type'], via: [], proof: '' }])
  })
})

describe('the drawing', () => {
  const wide = (n: number) => {
    const rows = Array.from({ length: n }, (_, i) => `| F${i} | x | [f${i}.md](./f${i}.md) |`)
    return buildMap(['| Feature | What | File |', '|---|---|---|', ...rows].join('\n'), {})
  }

  test('a layer of 15 features wraps: at most 6 side by side, at most 1170 px wide', () => {
    const map = wide(15)
    const rows = layers(map)
    expect(Math.max(...rows.map(row => row.length))).toBeLessThanOrEqual(MAX_COLS)
    expect(rows.flat().length).toBe(15)
    expect(rows.map(row => row.length)).toEqual([5, 5, 5])
    expect(renderSvg(map, () => 'idle').width).toBeLessThanOrEqual(1170)
  })

  test('six in a layer stay one row', () => {
    expect(layers(wide(6)).map(row => row.length)).toEqual([6])
  })

  test('runtime-only edges are dashed, unverified ones dotted, cross-cutting ones not drawn', () => {
    const { source } = renderSvg(buildMap(INDEX, FEATURES, edgesJson()), () => 'idle')
    const lines = source.match(/<line [^>]*>/g) ?? []
    expect(lines.length).toBe(2)
    expect(lines.filter(line => line.includes('stroke-dasharray="6 4"')).length).toBe(1)
    expect(lines.filter(line => line.includes('stroke-dasharray="2 4"')).length).toBe(1)
  })

  test('a map from the Mermaid block is drawn with solid lines, as before', () => {
    const { source } = renderSvg(buildMap(INDEX, FEATURES), () => 'idle')
    const lines = source.match(/<line [^>]*>/g) ?? []
    expect(lines.length).toBe(2)
    expect(lines.some(line => line.includes('stroke-dasharray'))).toBe(false)
  })
})
