// Tests für edges.mjs: ein kleines Wegwerf-Repo, darauf das Skript als Prozess.
// Aufruf: node --test mapper/scripts/edges.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { anchorsOf, renderPage } from './map-page.mjs'
import { writeOutputs } from './write-outputs.mjs'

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

// Aus dem Review: was beim Schreiben, Zählen und Prüfen schiefgehen kann.
describe('edges.mjs, the ways it must not fail', () => {
  const index = () => join(repo, 'docs/blueprints/INDEX.md')

  test('a file waiting under the old temporary name is left alone', () => {
    const old = `${edgesPath()}.tmp`
    writeFileSync(old, 'keep')
    const ran = run('--html')
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(readFileSync(old, 'utf8'), 'keep')
    rmSync(old)
    const left = readdirSync(dirname(edgesPath())).filter(name => name.endsWith('.tmp'))
    assert.deepEqual(left, [], 'no staging file stays behind')
  })

  test('a symlink under the old temporary name does not lead the write into a source file', t => {
    const old = `${edgesPath()}.tmp`
    const target = join(repo, 'src/stock/shelf.ts')
    try {
      symlinkSync(target, old)
    } catch (error) {
      t.skip(`no symlinks here (${error.code})`)
      return
    }
    const ran = run('--write')
    rmSync(old)
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(readFileSync(target, 'utf8'), FILES['src/stock/shelf.ts'])
  })

  test('when map.html cannot be written, edges.json stays as it was: both from one run or neither', () => {
    run('--write')
    const before = readFileSync(edgesPath())
    writeFileSync(join(repo, 'src/order/place.ts'), `${FILES['src/order/place.ts']}export class Fresh {}\n`)
    rmSync(mapPath(), { force: true })
    mkdirSync(mapPath())
    const ran = run('--html')
    rmSync(mapPath(), { recursive: true })
    writeFileSync(join(repo, 'src/order/place.ts'), FILES['src/order/place.ts'])
    assert.notEqual(ran.status, 0)
    assert.match(ran.stderr, /Nichts geschrieben/)
    assert.ok(before.equals(readFileSync(edgesPath())))
  })

  test('--check names a map.html that does not come from the edges.json beside it', () => {
    run('--html')
    assert.doesNotMatch(run('--check').stdout, /map\.html/)
    writeFileSync(mapPath(), readFileSync(mapPath(), 'utf8').replace('Nimmt Bestellungen an', 'Etwas Altes'))
    assert.match(run('--check').stdout, /map\.html passt nicht zu edges\.json/)
    run('--html')
  })

  test('a file name outside ASCII is counted like any other', () => {
    const path = join(repo, 'src/stock/größe.ts')
    writeFileSync(path, 'export const size = 1\n')
    run('--write')
    rmSync(path)
    assert.equal(readEdges().features[1].fileCount, 2)
  })

  test('a source file in a new, untracked folder makes isDirty true', () => {
    run('--write')
    assert.equal(readEdges().isDirty, false)
    mkdirSync(join(repo, 'src/stock/neu'))
    writeFileSync(join(repo, 'src/stock/neu/extra.ts'), 'export const extra = 1\n')
    run('--write')
    rmSync(join(repo, 'src/stock/neu'), { recursive: true })
    assert.equal(readEdges().isDirty, true)
    run('--write')
  })

  test('an empty "## Features" does not make the next table of links the feature list', () => {
    const cut = INDEX.replace(/\| Feature \| Kurzbeschreibung[\s\S]*?(?=\n## Zuordnung)/, '')
    assert.match(cut, /## Features\n\n\n## Zuordnung/)
    writeFileSync(index(), cut)
    const ran = run('--write')
    writeFileSync(index(), INDEX)
    assert.equal(ran.status, 2)
    assert.match(ran.stderr, /Keine Feature-Tabelle/)
  })

  test('a slug that is a path ends the run with 2 before anything is read or written', () => {
    writeFileSync(index(), INDEX.replace('[lager.md](./lager.md)', '[lager.md](./../../README.md)'))
    const ran = run('--check', '--write')
    writeFileSync(index(), INDEX)
    assert.equal(ran.status, 2)
    assert.match(ran.stderr, /Ungültiger Feature-Slug/)
  })

  test('a row whose link is no "./<slug>.md" ends the run with 2 instead of dropping the feature', () => {
    for (const target of ['./bad name.md', './.md', 'lager.md', './lager.txt']) {
      rmSync(edgesPath(), { force: true })
      writeFileSync(index(), INDEX.replace('[lager.md](./lager.md) |\n| Protokoll', `[lager.md](${target}) |\n| Protokoll`))
      const ran = run('--write')
      writeFileSync(index(), INDEX)
      assert.equal(ran.status, 2, target)
      assert.match(ran.stderr, /Ungültiger (Link|Feature-Slug)/, target)
      assert.equal(existsSync(edgesPath()), false, target)
    }
    run('--write')
  })

  // Ein Ordner-Symlink; unter Windows eine Junction, die ohne besondere Rechte geht.
  const linkDir = (target, path) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir')

  test('a blueprint folder behind a symlink is not written into: map.html of the application stays', t => {
    const web = join(repo, 'web')
    mkdirSync(web)
    writeFileSync(join(web, 'INDEX.md'), INDEX)
    writeFileSync(join(web, 'map.html'), 'the application')
    const link = join(repo, 'docs/linked')
    try {
      linkDir(web, link)
    } catch (error) {
      rmSync(web, { recursive: true })
      t.skip(`no symlinks here (${error.code})`)
      return
    }
    const ran = run('--index', 'docs/linked/INDEX.md', '--html')
    const page = readFileSync(join(web, 'map.html'), 'utf8')
    const wrote = existsSync(join(web, 'edges.json'))
    rmSync(link, { recursive: true })
    rmSync(web, { recursive: true })
    assert.equal(ran.status, 2)
    assert.match(ran.stderr, /hinter einem Symlink/)
    assert.equal(page, 'the application')
    assert.equal(wrote, false)
  })

  test('source files behind a linked folder are not read', t => {
    const outside = mkdtempSync(join(tmpdir(), 'edges-outside-'))
    writeFileSync(join(outside, 'secret.ts'), 'export class OutsideSecret {}\n')
    const link = join(repo, 'src/stock/extern')
    try {
      linkDir(outside, link)
    } catch (error) {
      rmSync(outside, { recursive: true })
      t.skip(`no symlinks here (${error.code})`)
      return
    }
    const ran = run('--write')
    const file = readEdges()
    rmSync(link, { recursive: true })
    rmSync(outside, { recursive: true })
    run('--write')
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(file.features[1].fileCount, 1)
    assert.doesNotMatch(JSON.stringify(file), /secret\.ts|OutsideSecret/)
  })

  test('the output is whole on a pipe, also when it is larger than a pipe buffer', () => {
    const many = Array.from({ length: 400 }, (_, i) => `| Füller ${i} | ${'x'.repeat(300)} | [f${i}.md](./f${i}.md) |`).join('\n')
    writeFileSync(index(), INDEX.replace('\n## Zuordnung', `${many}\n\n## Zuordnung`))
    const ran = run('--fragment')
    writeFileSync(index(), INDEX)
    assert.equal(ran.status, 0, ran.stderr)
    assert.ok(ran.stdout.length > 120000)
    assert.ok(ran.stdout.trimEnd().endsWith('</script>'))
  })
})

describe('writeOutputs: all new or all as before', () => {
  let dir = ''
  before(() => { dir = mkdtempSync(join(tmpdir(), 'edges-write-')) })
  after(() => rmSync(dir, { recursive: true, force: true }))
  // das echte fs, nur das n-te Umbenennen scheitert
  const failingAt = n => {
    let calls = 0
    return {
      copyFileSync,
      existsSync,
      unlinkSync,
      writeFileSync,
      renameSync: (from, to) => {
        calls++
        if (calls === n) throw new Error('EBUSY: locked')
        renameSync(from, to)
      },
    }
  }
  const names = () => readdirSync(dir).sort()

  test('both targets are replaced when nothing fails, and nothing else stays behind', () => {
    const a = join(dir, 'a.json'), b = join(dir, 'b.html')
    writeFileSync(a, 'old a')
    writeOutputs([[a, 'new a'], [b, 'new b']])
    assert.equal(readFileSync(a, 'utf8'), 'new a')
    assert.equal(readFileSync(b, 'utf8'), 'new b')
    assert.deepEqual(names(), ['a.json', 'b.html'])
  })

  test('the second rename fails: the first target is the old one again', () => {
    const a = join(dir, 'a.json'), b = join(dir, 'b.html')
    writeFileSync(a, 'old a')
    writeFileSync(b, 'old b')
    assert.throws(() => writeOutputs([[a, 'newer a'], [b, 'newer b']], failingAt(2)), /EBUSY/)
    assert.equal(readFileSync(a, 'utf8'), 'old a')
    assert.equal(readFileSync(b, 'utf8'), 'old b')
    assert.deepEqual(names(), ['a.json', 'b.html'])
  })

  test('the second rename fails and the first target did not exist before: it is gone again', () => {
    const a = join(dir, 'fresh.json'), b = join(dir, 'b.html')
    assert.throws(() => writeOutputs([[a, 'new'], [b, 'newer b']], failingAt(2)), /EBUSY/)
    assert.equal(existsSync(a), false)
    assert.equal(readFileSync(b, 'utf8'), 'old b')
    assert.deepEqual(names(), ['a.json', 'b.html'])
  })

  test('the first rename fails: nothing was replaced', () => {
    const a = join(dir, 'a.json'), b = join(dir, 'b.html')
    assert.throws(() => writeOutputs([[a, 'x'], [b, 'y']], failingAt(1)), /EBUSY/)
    assert.equal(readFileSync(a, 'utf8'), 'old a')
    assert.equal(readFileSync(b, 'utf8'), 'old b')
    assert.deepEqual(names(), ['a.json', 'b.html'])
  })
})

describe('the anchors of the page', () => {
  test('one anchor per feature: case stays, and two slugs never share one', () => {
    const anchors = anchorsOf(['API', 'api', 'a.b', 'a-b', 'a_b', 'f-a-b'])
    assert.equal(anchors.API, 'f-API')
    assert.equal(anchors.api, 'f-api')
    assert.equal(anchors['a.b'], 'f-a-b')
    assert.equal(anchors['a-b'], 'f-a-b-2')
    assert.equal(anchors['a_b'], 'f-a-b-3')
    assert.equal(new Set(Object.values(anchors)).size, 6)
    for (const anchor of Object.values(anchors)) assert.match(anchor, /^[A-Za-z0-9-]+$/)
  })

  test('the page carries the same function, and its script parses', () => {
    const html = renderPage({ schema: 1, generator: 't', commit: null, isDirty: false, lang: 'de', features: [], edges: [], unassigned: [], doubled: [] })
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1]
    assert.ok(script.startsWith('function anchorsOf('))
    assert.doesNotThrow(() => new Function(`return function(){${script}}`))
    assert.equal(html.includes('\r'), false)
  })

  test('each kind of edge has its own stroke', () => {
    const html = renderPage({ schema: 1, generator: 't', commit: null, isDirty: false, lang: 'de', features: [], edges: [], unassigned: [], doubled: [] })
    const dash = /DASH = (\{[^}]*\})/.exec(html)?.[1] ?? ''
    const strokes = [...dash.matchAll(/(\w+): '([^']*)'/g)].map(([, kind, stroke]) => [kind, stroke])
    assert.deepEqual(strokes.map(([kind]) => kind), ['build', 'type', 'runtime', 'http', 'cross'])
    assert.equal(new Set(strokes.map(([, stroke]) => stroke)).size, 5)
  })
})
