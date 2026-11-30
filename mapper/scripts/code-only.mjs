// Aus einem Quelltext das machen, worin nur noch Code steht: Kommentare und der Inhalt von Zeichenketten werden
// zu Leerzeichen. Jedes Zeichen bleibt an seiner Stelle (gleiche Länge, gleiche Zeilen), damit Zeile und Spalte
// eines Fundes stimmen. Stehen bleibt, was in einer Zeichenkette Code ist: der Ausdruck in {…} ($"…", f"…")
// und in ${…} (JavaScript-Vorlage, Kotlin); darin wird wieder genauso gelesen.
//
// Kein Parser. Die Regel im Zweifel: lieber eine Stelle zu viel ausblenden als eine zu wenig. Eine Zeichenkette,
// die in ihrer Zeile nicht endet, gilt bis zum Zeilenende.

export const langOf = path =>
  /\.(cs|razor|cshtml)$/i.test(path) ? 'cs' : /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(path) ? 'ts' : /\.go$/i.test(path) ? 'go' : /\.py$/i.test(path) ? 'py' : 'java'

const CHAR = /'(?:[^'\\\n]|\\(?:u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|x[0-9a-fA-F]{1,4}|[^\n]))'/y
const IDENT = /[A-Za-z_][\w]*/y
// Nach diesen Zeichen und Wörtern beginnt mit "/" ein regulärer Ausdruck, sonst ist es eine Division.
const BEFORE_REGEX = '(,=:[!&|?{;+-*%~^'
const WORD_BEFORE_REGEX = /^(return|typeof|case|in|of|void|delete|throw|yield|await|do|else)$/

const scanText = (text, lang, isKotlin) => {
  const n = text.length
  const out = text.split('')
  const hide = (from, to) => {
    for (let k = from; k < to && k < n; k++) if (out[k] !== '\n') out[k] = ' '
  }
  const at = (s, i) => text.startsWith(s, i)
  const run = (ch, i) => {
    let k = i
    while (text[k] === ch) k++
    return k - i
  }
  const eol = i => {
    const e = text.indexOf('\n', i)
    return e < 0 ? n : e
  }
  const match = (re, i) => {
    re.lastIndex = i
    return re.exec(text)
  }

  // Eine Zeichenkette ab `start` (mit Präfix), Inhalt ab `open`. Zurück: die Stelle hinter ihr.
  //   close: Endzeichen; isRun: eine Folge von mindestens so vielen Anführungszeichen beendet (Rohzeichenkette)
  //   isMulti: darf über Zeilen gehen; esc: 'backslash' | 'double' | 'none'
  //   hole: null | { kind: 'brace', n } | { kind: 'dollar', hasIdent }
  const string = (start, open, o) => {
    let seg = start
    let k = open
    while (k < n) {
      const ch = text[k]
      if (ch === '\n' && !o.isMulti) break
      if (o.esc === 'backslash' && ch === '\\') {
        // "\" vor dem Zeilenende setzt eine einzeilige Zeichenkette nur dort fort, wo die Sprache es erlaubt.
        if (text[k + 1] === '\n' && !o.isMulti && !o.hasContinuation) { k++; break }
        k += 2
        continue
      }
      if (o.esc === 'double' && ch === '"' && text[k + 1] === '"') { k += 2; continue }
      if (o.isRun && ch === o.close[0]) {
        const r = run(ch, k)
        if (r >= o.close.length) { hide(seg, k + r); return k + r }
        k += r
        continue
      }
      if (!o.isRun && at(o.close, k)) { hide(seg, k + o.close.length); return k + o.close.length }
      if (o.hole?.kind === 'brace' && ch === '{') {
        const r = run('{', k)
        // {{ ist eine wörtliche Klammer; bei $$"""…""" öffnen erst so viele Klammern wie Dollarzeichen.
        if (o.hole.n === 1 && r >= 2) { k += 2; continue }
        if (r < o.hole.n) { k += r; continue }
        const inside = k + r
        hide(seg, inside)
        const end = code(inside, { isLine: !o.isMulti })
        seg = end
        if (text[end] !== '}') { k = end; continue }
        k = end + Math.min(o.hole.n, run('}', end))
        continue
      }
      if (o.hole?.kind === 'dollar' && ch === '$') {
        if (text[k + 1] === '{') {
          hide(seg, k + 2)
          const end = code(k + 2, { isLine: !o.isMulti })
          seg = end
          k = text[end] === '}' ? end + 1 : end
          continue
        }
        const name = o.hole.hasIdent ? match(IDENT, k + 1) : null
        if (name) {
          hide(seg, k + 1)
          seg = k + 1 + name[0].length
          k = seg
          continue
        }
      }
      k++
    }
    hide(seg, k)
    return k
  }

  // Beginnt an `i` eine Zeichenkette, wird sie gelesen; zurück die Stelle dahinter, sonst `i`.
  const stringAt = i => {
    const ch = text[i]
    if (lang === 'cs') {
      const m = match(/(\$+@?|@\$?)?("+)/y, i)
      if (m) {
        const prefix = m[1] ?? ''
        const quotes = m[2].length
        const hole = prefix.includes('$') ? { kind: 'brace', n: 1 } : null
        if (quotes >= 3 && !prefix.includes('@')) {
          const dollars = prefix.length
          return string(i, i + m[0].length, { close: '"'.repeat(quotes), isRun: true, isMulti: true, esc: 'none', hole: dollars ? { kind: 'brace', n: dollars } : null })
        }
        const open = i + prefix.length + 1
        if (prefix.includes('@')) return string(i, open, { close: '"', isMulti: true, esc: 'double', hole })
        return string(i, open, { close: '"', isMulti: false, esc: 'backslash', hole })
      }
    } else if (lang === 'ts') {
      if (ch === '"' || ch === "'") return string(i, i + 1, { close: ch, isMulti: false, esc: 'backslash', hasContinuation: true })
      if (ch === '`') return string(i, i + 1, { close: '`', isMulti: true, esc: 'backslash', hole: { kind: 'dollar', hasIdent: false } })
    } else if (lang === 'go') {
      if (ch === '"') return string(i, i + 1, { close: '"', isMulti: false, esc: 'backslash' })
      if (ch === '`') return string(i, i + 1, { close: '`', isMulti: true, esc: 'none' })
    } else if (lang === 'py') {
      if (ch === '"' || ch === "'") return pyString(i, i, '')
    } else {
      const hole = isKotlin ? { kind: 'dollar', hasIdent: true } : null
      if (at('"""', i)) return string(i, i + 3, { close: '"""', isRun: true, isMulti: true, esc: isKotlin ? 'none' : 'backslash', hole })
      if (ch === '"') return string(i, i + 1, { close: '"', isMulti: false, esc: 'backslash', hole })
    }
    // Ein Zeichen in Hochkommas ('a', '\n'); ein einzelnes Hochkomma sonst bleibt Code.
    if (ch === "'" && lang !== 'ts' && lang !== 'py') {
      const m = match(CHAR, i)
      if (m) { hide(i, i + m[0].length); return i + m[0].length }
    }
    return i
  }
  const pyString = (start, quoteAt, prefix) => {
    const q = text[quoteAt]
    const isTriple = at(q.repeat(3), quoteAt)
    const hole = /f/i.test(prefix) ? { kind: 'brace', n: 1 } : null
    return string(start, quoteAt + (isTriple ? 3 : 1), { close: isTriple ? q.repeat(3) : q, isMulti: isTriple, esc: 'backslash', hasContinuation: true, hole })
  }

  // Code ab `i`. Ohne `hole` bis zum Ende; mit `hole` bis zur schliessenden Klammer des Ausdrucks (zurück: ihre
  // Stelle) oder, in einer einzeiligen Zeichenkette, bis zum Zeilenende.
  const code = (i, hole) => {
    let depth = 0
    let last = ''
    let lastWord = ''
    while (i < n) {
      const ch = text[i]
      if (hole) {
        if (ch === '\n' && hole.isLine) return i
        if (ch === '}') {
          if (depth === 0) return i
          depth--
        } else if (ch === '{') depth++
      }
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue }
      if (lang === 'py') {
        // In einem Ausdruck {x:#x} ist "#" eine Formatangabe, kein Kommentar.
        if (ch === '#' && !hole) { const e = eol(i); hide(i, e); i = e; continue }
      } else {
        if (at('//', i)) { const e = eol(i); hide(i, e); i = e; continue }
        if (at('/*', i)) {
          const e = text.indexOf('*/', i + 2)
          const end = e < 0 ? n : e + 2
          hide(i, end)
          i = end
          continue
        }
      }
      const word = match(IDENT, i)
      if (word) {
        const after = i + word[0].length
        const next = text[after]
        if (lang === 'py' && (next === '"' || next === "'") && /^[rRbBfFuU]{1,2}$/.test(word[0])) {
          i = pyString(i, after, word[0])
          last = 'x'
          lastWord = ''
          continue
        }
        last = 'a'
        lastWord = word[0]
        i = after
        continue
      }
      const after = stringAt(i)
      if (after > i) { i = after; last = 'x'; lastWord = ''; continue }
      if (lang === 'ts' && ch === '/' && (last === '' || BEFORE_REGEX.includes(last) || (last === 'a' && WORD_BEFORE_REGEX.test(lastWord)))) {
        // Regulärer Ausdruck: bis zum "/" ausserhalb einer Zeichenklasse. Endet er in der Zeile nicht, gilt die Zeile.
        const lineEnd = eol(i)
        let k = i + 1
        let isClass = false
        let end = -1
        while (k < lineEnd) {
          const c = text[k]
          if (c === '\\') { k += 2; continue }
          if (c === '[') isClass = true
          else if (c === ']') isClass = false
          else if (c === '/' && !isClass) { end = k + 1; break }
          k++
        }
        if (end < 0) end = lineEnd
        hide(i, end)
        i = end
        last = 'x'
        lastWord = ''
        continue
      }
      last = ch
      lastWord = ''
      i++
    }
    return i
  }

  code(0, null)
  return out.join('')
}

// Razor: Attributwerte sind dort oft Code (TItem="Document"), darum bleiben Zeichenketten stehen. Leer wird der
// Fliesstext hinter "@:" bis auf die @-Ausdrücke darin; "@@" ist ein wörtliches "@" und kein Ausdruck.
const RAZOR_PART = /@@|@(?:\([^)\n]*\)|[A-Za-z_][\w.]*(?:\([^)\n]*\))?)/g
const razorText = stripped =>
  stripped.replace(/@:[^\n]*/g, line => {
    let out = ''
    let last = 0
    for (const part of line.matchAll(RAZOR_PART)) {
      const isCode = part[0] !== '@@' && part.index >= 2
      out += ' '.repeat(part.index - last) + (isCode ? part[0] : ' '.repeat(part[0].length))
      last = part.index + part[0].length
    }
    return out + ' '.repeat(line.length - last)
  })

// raw: der Text der Datei; stripped: derselbe ohne Kommentare (für Razor, wie ihn edges.mjs schon hat).
export const codeOnly = (raw, stripped, path) =>
  /\.(razor|cshtml)$/i.test(path) ? razorText(stripped) : scanText(raw, langOf(path), /\.kts?$/i.test(path))
