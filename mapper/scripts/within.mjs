// Liegt ein Pfad in einem Ordner? Eigene Datei, damit sich beide Pfadarten prüfen lassen (path.win32, path.posix),
// gleich auf welchem System der Test läuft.
// relative, isAbsolute, sep: aus node:path oder einer seiner beiden Fassungen. root und target: aufgelöste Pfade.
// Ja, wenn der Weg von root zu target nicht nach oben führt und nicht auf ein anderes Laufwerk.
export const isWithinBy = (relative, isAbsolute, sep, root, target) => {
  const rel = relative(root, target)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}
