// Mehrere Ausgaben eines Laufs so schreiben, dass am Ende alle neu sind oder alle wie vorher.
// Eigene Datei, damit sich das Scheitern mitten im Veröffentlichen prüfen lässt (fs wird hineingereicht).
import { randomBytes } from 'node:crypto'
import { constants, copyFileSync, existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

const REAL = { copyFileSync, existsSync, renameSync, unlinkSync, writeFileSync }

// outputs: [[pfad, text], …]. Wirft bei einem Fehler; dann steht jedes Ziel wieder so da wie vor dem Aufruf.
// 1. Jede Ausgabe vollständig in eine neue Nachbardatei. Der Name ist zufällig und die Datei wird exklusiv
//    angelegt ("wx"): ein vorbereiteter Symlink unter einem festen Namen kann den Schreibzugriff nicht umlenken.
// 2. Von jedem vorhandenen Ziel eine Kopie daneben, ebenfalls exklusiv.
// 3. Alle Nachbardateien auf ihre Ziele umbenennen. Scheitert eine, kommen die schon ersetzten Ziele aus den
//    Kopien zurück, und ein Ziel, das es vorher nicht gab, wird wieder entfernt.
export const writeOutputs = (outputs, fs = REAL) => {
  const name = (path, end) => `${path}.${randomBytes(6).toString('hex')}.${end}`
  const staged = [] // [nachbar, ziel]
  const kept = new Map() // ziel -> kopie oder null (gab es nicht)
  const published = []
  const drop = path => { try { fs.unlinkSync(path) } catch {} }
  try {
    for (const [path, text] of outputs) {
      const beside = name(path, 'tmp')
      fs.writeFileSync(beside, text, { encoding: 'utf8', flag: 'wx' })
      staged.push([beside, path])
    }
    for (const [path] of outputs) {
      if (!fs.existsSync(path)) { kept.set(path, null); continue }
      const copy = name(path, 'bak')
      fs.copyFileSync(path, copy, constants.COPYFILE_EXCL)
      kept.set(path, copy)
    }
    for (const [beside, path] of staged) {
      fs.renameSync(beside, path)
      published.push(path)
    }
  } catch (error) {
    const lost = []
    for (const path of published.reverse()) {
      const copy = kept.get(path)
      try {
        if (copy === null) fs.unlinkSync(path)
        else { fs.renameSync(copy, path); kept.set(path, null) }
      } catch { lost.push(path) }
    }
    for (const [beside] of staged) drop(beside)
    // Eine Kopie, die nicht zurückgespielt werden konnte, bleibt liegen: sie ist dann der einzige alte Stand.
    for (const [path, copy] of kept) if (copy !== null && !lost.includes(path)) drop(copy)
    if (lost.length) error.message += ` (nicht zurückgesetzt: ${lost.join(', ')}; der alte Stand liegt als .bak daneben)`
    throw error
  }
  for (const copy of kept.values()) if (copy !== null) drop(copy)
}
