// Liegt ein Pfad in einem Ordner? Eigene Datei, damit sich beide Pfadarten prüfen lassen ("\" und "/"), gleich
// auf welchem System der Test läuft.
// sep: das Trennzeichen. root und target: aufgelöste Pfade (realpath), in der Schreibweise des Dateisystems.
// Ja, wenn target der Ordner selbst ist oder mit ihm und einem Trennzeichen beginnt. Verglichen wird genau,
// auch Gross und Klein: "X:\work\REPO" liegt nicht in "X:\work\repo" (Windows kann beide nebeneinander haben).
// Ein Ordner, der schon auf dem Trennzeichen endet ("X:\", "/"), bekommt kein zweites.
export const isWithinBy = (sep, root, target) => target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
