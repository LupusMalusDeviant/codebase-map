// Mehrere Ausgaben eines Laufs so schreiben, dass am Ende alle neu sind oder alle wie vorher.
// Eigene Datei, damit sich das Scheitern mitten im Schreiben und Veröffentlichen prüfen lässt (fs wird hineingereicht).
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'

const REAL = { closeSync, existsSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync }

// outputs: [[pfad, text], …]. Wirft bei einem Fehler; dann steht jedes Ziel wieder so da wie vor dem Aufruf.
// 1. Jede Ausgabe vollständig in eine neue Nachbardatei. Der Name ist zufällig und die Datei wird exklusiv
//    angelegt ("wx"): ein vorbereiteter Symlink unter einem festen Namen kann den Schreibzugriff nicht umlenken.
// 2. Von jedem vorhandenen Ziel eine Kopie daneben, ebenso angelegt.
// 3. Alle Nachbardateien auf ihre Ziele umbenennen. Scheitert eine, kommen die schon ersetzten Ziele aus den
//    Kopien zurück, und ein Ziel, das es vorher nicht gab, wird wieder entfernt.
// Was dieser Aufruf angelegt hat, räumt er auch nach einem halben Schreiben wieder weg.
export const writeOutputs = (outputs, fs = REAL) => {
  const name = (path, end) => `${path}.${randomBytes(6).toString('hex')}.${end}`
  const owned = new Set() // jede Datei, die dieser Aufruf angelegt hat und die noch daliegt
  const staged = [] // [nachbar, ziel]
  const kept = new Map() // ziel -> kopie oder null (gab es nicht)
  const published = []
  // Erst anlegen, dann als eigene merken, dann füllen: scheitert das Füllen, ist die halbe Datei bekannt.
  const create = (path, data) => {
    const fd = fs.openSync(path, 'wx')
    owned.add(path)
    try { fs.writeFileSync(fd, data) } finally { fs.closeSync(fd) }
  }
  const drop = path => { try { fs.unlinkSync(path) } catch {} owned.delete(path) }
  try {
    for (const [path, text] of outputs) {
      const beside = name(path, 'tmp')
      create(beside, text)
      staged.push([beside, path])
    }
    for (const [path] of outputs) {
      if (!fs.existsSync(path)) { kept.set(path, null); continue }
      const copy = name(path, 'bak')
      create(copy, fs.readFileSync(path))
      kept.set(path, copy)
    }
    for (const [beside, path] of staged) {
      fs.renameSync(beside, path)
      owned.delete(beside)
      published.push(path)
    }
  } catch (error) {
    const lost = []
    for (const path of published.reverse()) {
      const copy = kept.get(path)
      try {
        if (copy === null) fs.unlinkSync(path)
        else { fs.renameSync(copy, path); owned.delete(copy) }
      } catch {
        lost.push(path)
        // Diese Kopie ist jetzt der einzige alte Stand: sie bleibt liegen.
        if (copy !== null) owned.delete(copy)
      }
    }
    for (const path of [...owned]) drop(path)
    if (lost.length) error.message += ` (nicht zurückgesetzt: ${lost.join(', ')}; der alte Stand liegt als .bak daneben)`
    throw error
  }
  for (const path of [...owned]) drop(path)
}
