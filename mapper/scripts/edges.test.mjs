// Tests für edges.mjs: ein kleines Wegwerf-Repo, darauf das Skript als Prozess.
// Aufruf: node --test mapper/scripts/edges.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'edges.mjs')

const INDEX = `# Codebase-Blueprint

**Stand (Commit):** 0000000

## Features

| Feature | Kurzbeschreibung | Blueprint |
|---------|------------------|-----------|
| Bestellung | Nimmt Bestellungen an | [bestellung.md](./bestellung.md) |
| Lager & "Bestand" | Führt den Bestand | [lager.md](./lager.md) |
| Protokoll | Schreibt das Audit-Log | [protokoll.md](./protokoll.md) |

## Zuordnung

| Feature | Pfade | Rolle |
|---------|-------|-------|
| [Bestellung](./bestellung.md) | \`src/order/**\` | fach |
| [Lager](./lager.md) | \`src/stock/**\` | fach |
| [Protokoll](./protokoll.md) | \`src/audit/**\` | Querschnitt |
`

const FILES = {
  'docs/blueprints/INDEX.md': INDEX,
  'docs/blueprints/bestellung.md': '# Bestellung\n\n## Dateien\n\n- `src/order/place.ts`\n',
  'docs/blueprints/lager.md': '# Lager\n\n## Dateien\n\n- `src/stock/shelf.ts`\n',
  'docs/blueprints/protokoll.md': '# Protokoll\n\n## Dateien\n\n- `src/audit/trail.ts`\n',
  'src/stock/shelf.ts': 'export class StockShelf {\n  take() {}\n}\n',
  'src/audit/trail.ts': 'export class TrailWriter {\n  note() {}\n}\n',
  'src/order/place.ts': "import { StockShelf } from '../stock/shelf'\nimport { TrailWriter } from '../audit/trail'\nexport const place = (s: StockShelf, t: TrailWriter) => s.take()\n",
  'src/loose/alone.ts': 'export const alone = 1\n',
}

let repo = ''
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
const run = (...args) => spawnSync(process.execPath, [SCRIPT, repo, ...args], { encoding: 'utf8' })
const edgesPath = () => join(repo, 'docs/blueprints/edges.json')
const mapPath = () => join(repo, 'docs/blueprints/map.html')
const readEdges = () => JSON.parse(readFileSync(edgesPath(), 'utf8'))

before(() => {
  repo = mkdtempSync(join(tmpdir(), 'edges-test-'))
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text, 'utf8')
  }
  git('init', '-q')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init')
})

after(() => rmSync(repo, { recursive: true, force: true }))

describe('edges.mjs', () => {
  test('without the new switches nothing is written and the section still has its Mermaid block', () => {
    const ran = run()
    assert.equal(ran.status, 0, ran.stderr)
    assert.match(ran.stdout, /## Kanten \(geprüft\)/)
    assert.match(ran.stdout, /```mermaid\ngraph LR/)
    assert.equal(existsSync(edgesPath()), false)
  })

  test('--no-mermaid leaves the block out, the table stays', () => {
    const ran = run('--no-mermaid')
    assert.equal(ran.status, 0, ran.stderr)
    assert.doesNotMatch(ran.stdout, /```mermaid/)
    assert.match(ran.stdout, /\| Von \| Nach \| Art \| via \| Beleg \|/)
  })

  test('--write: edges.json follows the contract', () => {
    const ran = run('--write')
    assert.equal(ran.status, 0, ran.stderr)
    const file = readEdges()
    assert.equal(file.schema, 1)
    assert.match(file.generator, /^edges\.mjs \d+\.\d+\.\d+$/)
    assert.equal(file.commit, git('rev-parse', 'HEAD').trim())
    assert.equal(file.isDirty, false)
    assert.equal(file.lang, 'de')
    assert.deepEqual(file.features.map(f => f.slug), ['bestellung', 'lager', 'protokoll'])
    assert.deepEqual(file.features[0], {
      slug: 'bestellung',
      name: 'Bestellung',
      summary: 'Nimmt Bestellungen an',
      role: 'domain',
      globs: ['src/order/**'],
      fileCount: 1,
    })
    assert.equal(file.features[1].name, 'Lager & "Bestand"')
    assert.equal(file.features[2].role, 'cross')
    assert.deepEqual(file.edges, [
      { from: 'bestellung', to: 'lager', kinds: ['type'], via: ['StockShelf'], proof: 'src/order/place.ts:1' },
      { from: 'bestellung', to: 'protokoll', kinds: ['cross'], via: ['TrailWriter'], proof: 'src/order/place.ts:2' },
    ])
    assert.deepEqual(file.unassigned, ['src/loose/alone.ts'])
    assert.deepEqual(file.doubled, [])
    const slugs = new Set(file.features.map(f => f.slug))
    for (const e of file.edges) assert.ok(slugs.has(e.from) && slugs.has(e.to))
  })

  test('two runs on the same state give the same bytes', () => {
    run('--write')
    const first = readFileSync(edgesPath())
    run('--write')
    assert.ok(first.equals(readFileSync(edgesPath())))
    assert.ok(first.toString('utf8').endsWith('}\n'))
    assert.equal(first.includes(13), false, 'no carriage return')
    assert.equal(existsSync(`${edgesPath()}.tmp`), false)
  })

  test('--lang en writes the language, the kinds stay neutral', () => {
    run('--write', '--lang', 'en')
    const file = readEdges()
    assert.equal(file.lang, 'en')
    assert.deepEqual(file.edges[0].kinds, ['type'])
    run('--write')
  })

  test('--json on stdout is as before (German kinds), also beside --write', () => {
    const ran = run('--json')
    const out = JSON.parse(ran.stdout)
    assert.deepEqual(out.edges[0].kinds, ['Typ'])
    assert.deepEqual(Object.keys(out), ['sources', 'assigned', 'unassigned', 'doubled', 'edges', 'check'])
  })

  test('--check: a fitting edges.json is fine, a stale or missing one is reported', () => {
    run('--write')
    assert.doesNotMatch(run('--check').stdout, /edges\.json/)
    const file = readEdges()
    writeFileSync(edgesPath(), `${JSON.stringify({ ...file, commit: 'other', isDirty: true }, null, 2)}\n`)
    assert.doesNotMatch(run('--check').stdout, /edges\.json/, 'commit and isDirty do not count')
    writeFileSync(edgesPath(), `${JSON.stringify({ ...file, edges: [] }, null, 2)}\n`)
    assert.match(run('--check').stdout, /edges\.json passt nicht/)
    rmSync(edgesPath())
    assert.match(run('--check').stdout, /edges\.json fehlt/)
    run('--write')
  })

  test('a changed source file makes isDirty true', () => {
    writeFileSync(join(repo, 'src/stock/shelf.ts'), `${FILES['src/stock/shelf.ts']}// changed\n`)
    run('--write')
    assert.equal(readEdges().isDirty, true)
    writeFileSync(join(repo, 'src/stock/shelf.ts'), FILES['src/stock/shelf.ts'])
  })

  test('--html writes map.html and edges.json from the same run, the same bytes twice', () => {
    rmSync(edgesPath(), { force: true })
    const ran = run('--html')
    assert.equal(ran.status, 0, ran.stderr)
    assert.ok(existsSync(edgesPath()), '--html switches --write on')
    const first = readFileSync(mapPath())
    run('--html')
    assert.ok(first.equals(readFileSync(mapPath())))
    const html = first.toString('utf8')
    assert.ok(html.startsWith('<!doctype html>\n<html lang="de">'))
    assert.equal(first.includes(13), false, 'no carriage return')
    // the data is the content of edges.json
    const data = JSON.parse(/<script type="application\/json" id="cm-data">(.*?)<\/script>/s.exec(html)[1])
    assert.deepEqual(data, readEdges())
  })

  test('map.html loads nothing from outside', () => {
    const html = readFileSync(mapPath(), 'utf8')
    assert.doesNotMatch(html, /\b(src|href)\s*=\s*["']?(https?:)?\/\//i)
    // url(#…) is a reference inside the page (the arrow heads), anything else would load
    assert.doesNotMatch(html, /@import|url\((?!#)|<link\b|<iframe\b|<img\b/i)
    assert.doesNotMatch(html, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document\.cookie/)
    assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/)
    assert.equal((html.match(/<script\b/g) ?? []).length, 2)
  })

  test('a feature name with markup stays text: nothing in it ends the data or becomes an element', () => {
    const index = join(repo, 'docs/blueprints/INDEX.md')
    writeFileSync(index, INDEX.replace('| Bestellung | Nimmt Bestellungen an |', '| Bestellung</script><img src=x onerror=alert(1)> | <b>fett</b> & "quote" |'))
    const html = run('--fragment').stdout
    writeFileSync(index, INDEX)
    assert.doesNotMatch(html, /<img/i)
    assert.doesNotMatch(html, /<b>fett/)
    assert.equal((html.match(/<\/script>/g) ?? []).length, 2)
    const data = JSON.parse(/<script type="application\/json" id="cm-data">(.*?)<\/script>/s.exec(html)[1])
    assert.equal(data.features[0].name, 'Bestellung</script><img src=x onerror=alert(1)>')
    assert.equal(data.features[0].summary, '<b>fett</b> & "quote"')
  })

  test('--fragment prints the page without the document frame and writes nothing', () => {
    rmSync(edgesPath(), { force: true })
    rmSync(mapPath(), { force: true })
    const ran = run('--fragment', '--write', '--html')
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(existsSync(edgesPath()), false)
    assert.equal(existsSync(mapPath()), false)
    assert.ok(ran.stdout.startsWith('<title>Codebase-Karte</title>'))
    assert.doesNotMatch(ran.stdout, /<!doctype|<html|<head|<body|<\/body|<\/html/i)
    assert.match(ran.stdout, /data-fragment="1"/)
    assert.doesNotMatch(ran.stdout, /## Kanten/)
  })

  test('without a mapping the script ends with 2 and writes nothing', () => {
    rmSync(edgesPath(), { force: true })
    const index = join(repo, 'docs/blueprints/INDEX.md')
    writeFileSync(index, INDEX.slice(0, INDEX.indexOf('## Zuordnung')))
    const ran = run('--write')
    assert.equal(ran.status, 2)
    assert.equal(existsSync(edgesPath()), false)
    writeFileSync(index, INDEX)
  })
})
