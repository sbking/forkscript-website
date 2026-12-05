// A small code editor: a transparent <textarea> over a highlighted <pre>, with a line
// gutter, Tab/Shift+Tab indentation, auto-indent on Enter, and comment toggling.
// Edits go through execCommand('insertText') so the browser's native undo keeps working.

const KEYWORDS = new Set(('import export default from const let var function return if else for while do break continue switch case new ' +
  'typeof instanceof in of as type interface async await void delete throw try catch finally class extends this yield').split(' '))
const LITERALS = new Set(['true', 'false', 'null', 'undefined'])
const TYPES = new Set(['string', 'number', 'boolean', 'any', 'unknown', 'never', 'object', 'bigint'])
const API = new Set(['spawn', 'join', 'yield', 'waitUntil', 'step', 'choose', 'maybe', 'exploreAsync', 'assert', 'assume', 'watch'])
const SECTIONS = new Set([])
const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?)|(\d[\w.]*)|([A-Za-z_$][\w$]*)|(\s+)|([^\sA-Za-z_$\d'"`])/y

const escape = text => text.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[char]))

/** Tokenise TypeScript source into one HTML string per line. */
export function highlight(source) {
  const lines = ['']
  const emit = (kind, text) => {
    const parts = text.split('\n')
    parts.forEach((part, index) => {
      if (index) lines.push('')
      if (part) lines[lines.length - 1] += kind ? `<span class="t-${kind}">${escape(part)}</span>` : escape(part)
    })
  }
  let previous = '', beforePrevious = ''
  TOKEN.lastIndex = 0
  for (let match; TOKEN.lastIndex < source.length && (match = TOKEN.exec(source));) {
    const [text, comment, string, number, word, space] = match
    if (space) { emit('', text); continue }
    let kind = 'p'
    if (comment) kind = 'c'
    else if (string) kind = 's'
    else if (number) kind = 'n'
    else if (word) {
      const next = /^\s*(.)/.exec(source.slice(TOKEN.lastIndex))?.[1] ?? ''
      if (previous === '.' && (beforePrevious === 'm' || beforePrevious === 'api') && API.has(word)) kind = 'api'
      else if (word === 'defineModel' && previous !== '.') kind = 'api'
      else if ((previous === '{' || previous === ',') && SECTIONS.has(word) && (next === ':' || next === '(')) kind = 'sec'
      else if (previous !== '.' && KEYWORDS.has(word)) kind = 'k'
      else if (LITERALS.has(word)) kind = 'l'
      else if (TYPES.has(word) && previous !== '.') kind = 'ty'
      else if (/^[A-Z]/.test(word)) kind = 'ty'
      else if (next === '(') kind = 'f'
      else kind = ''
    }
    emit(kind, text)
    beforePrevious = previous; previous = text
  }
  return lines
}

export function createEditor(root, { onChange, onRun, onCursor } = {}) {
  root.innerHTML = '<div class="ed-scroll" data-rhythm-surface="scroll" data-rhythm-label="editor"><div class="ed-gutter" aria-hidden="true" data-rhythm-audit="true"></div><div class="ed-code">' +
    '<pre class="ed-hl" aria-hidden="true" data-rhythm-audit="true"></pre>' +
    '<textarea class="ed-input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="TypeScript model source"></textarea></div></div>'
  const scroll = root.firstChild, gutter = scroll.children[0], pre = scroll.querySelector('pre'), input = scroll.querySelector('textarea')
  let marks = { diff: new Set(), error: 0 }, activeLine = -1

  const lineOf = offset => input.value.slice(0, offset).split('\n').length
  const paint = () => {
    const lines = highlight(input.value)
    const classes = index => (marks.diff.has(index + 1) ? ' is-diff' : '') + (marks.error === index + 1 ? ' is-error' : '')
    pre.innerHTML = lines.map((html, index) => `<div class="ed-line${classes(index)}">${html || '​'}</div>`).join('')
    gutter.innerHTML = lines.map((_, index) => `<div class="ed-num${classes(index)}">${index + 1}</div>`).join('')
    activeLine = -1; cursor()
  }
  const cursor = () => {
    const focused = document.activeElement === input
    const line = lineOf(input.selectionStart), column = input.selectionStart - input.value.lastIndexOf('\n', input.selectionStart - 1)
    const next = focused && input.selectionStart === input.selectionEnd ? line : 0
    if (next !== activeLine) {
      for (const parent of [pre, gutter]) {
        parent.children[activeLine - 1]?.classList.remove('is-active')
        parent.children[next - 1]?.classList.add('is-active')
      }
      activeLine = next
    }
    onCursor?.(line, column)
  }
  const replace = (start, end, text, selectStart, selectEnd) => {
    input.focus(); input.setSelectionRange(start, end)
    if (!document.execCommand('insertText', false, text)) { input.setRangeText(text, start, end, 'end'); input.dispatchEvent(new Event('input')) }
    if (selectStart !== undefined) input.setSelectionRange(selectStart, selectEnd ?? selectStart)
  }
  const selectedLines = () => {
    const value = input.value, start = value.lastIndexOf('\n', input.selectionStart - 1) + 1
    const tail = input.selectionEnd > input.selectionStart && value[input.selectionEnd - 1] === '\n' ? input.selectionEnd - 1 : input.selectionEnd
    const found = value.indexOf('\n', tail), end = found < 0 ? value.length : found
    return { start, end, lines: value.slice(start, end).split('\n') }
  }
  const rewriteLines = change => {
    const { start, end, lines } = selectedLines(), next = lines.map(change)
    const before = input.selectionStart, after = input.selectionEnd, multi = lines.length > 1 || before !== after
    const text = next.join('\n')
    if (text === lines.join('\n')) return
    const firstDelta = next[0].length - lines[0].length
    replace(start, end, text, multi ? start : Math.max(start, before + firstDelta), multi ? start + text.length : Math.max(start, before + firstDelta))
  }

  input.addEventListener('input', () => { paint(); onChange?.(input.value) })
  input.addEventListener('keydown', event => {
    const command = event.metaKey || event.ctrlKey
    if (command && event.key === 'Enter') { event.preventDefault(); onRun?.(); return }
    if (event.key === 'Escape') { input.blur(); return }
    if (event.key === 'Tab' && !command && !event.altKey) {
      event.preventDefault()
      const multi = input.value.slice(input.selectionStart, input.selectionEnd).includes('\n')
      if (event.shiftKey) rewriteLines(line => line.replace(/^ {1,2}|^\t/, ''))
      else if (multi) rewriteLines(line => line ? '  ' + line : line)
      else replace(input.selectionStart, input.selectionEnd, '  ')
      return
    }
    if (command && event.key === '/') {
      event.preventDefault()
      const { lines } = selectedLines(), content = lines.filter(line => line.trim())
      const commented = content.length > 0 && content.every(line => /^\s*\/\//.test(line))
      rewriteLines(line => !line.trim() ? line : commented ? line.replace(/^(\s*)\/\/ ?/, '$1') : line.replace(/^(\s*)/, '$1// '))
      return
    }
    if (event.key === 'Enter' && !command && !event.shiftKey && !event.altKey && !event.isComposing) {
      event.preventDefault()
      const value = input.value, at = input.selectionStart
      const line = value.slice(value.lastIndexOf('\n', at - 1) + 1, at), indent = /^[ \t]*/.exec(line)[0]
      const opens = /[{[(]\s*$/.test(line), closes = opens && /^[}\])]/.test(value.slice(input.selectionEnd))
      const text = '\n' + indent + (opens ? '  ' : '') + (closes ? '\n' + indent : '')
      replace(at, input.selectionEnd, text, at + 1 + indent.length + (opens ? 2 : 0))
    }
  })
  for (const type of ['keyup', 'click', 'focus', 'blur', 'select']) input.addEventListener(type, cursor)
  document.addEventListener('selectionchange', () => { if (document.activeElement === input) cursor() })

  return {
    input,
    getValue: () => input.value,
    setValue(text) { input.value = text; scroll.scrollTop = 0; scroll.scrollLeft = 0; paint() },
    setMarks(next) {
      const diff = next.diff ?? marks.diff, error = next.error ?? 0
      if (error === marks.error && diff.size === marks.diff.size && [...diff].every(line => marks.diff.has(line))) return
      marks = { diff, error }; paint()
    },
    revealLine(line, focus = false) {
      const height = parseFloat(getComputedStyle(pre).lineHeight) || 24
      scroll.scrollTo({ top: Math.max(0, (line - 1) * height - scroll.clientHeight / 3) })
      if (focus) {
        const offset = input.value.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0)
        input.focus({ preventScroll: true }); input.setSelectionRange(offset, offset); cursor()
      }
    },
  }
}

/** 1-based line numbers of `current` that have no counterpart in `other` (LCS over lines). */
export function changedLines(current, other) {
  const a = current.split('\n').map(line => line.trimEnd()), b = other.split('\n').map(line => line.trimEnd())
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  }
  const changed = new Set()
  for (let i = 0, j = 0; i < a.length;) {
    if (j < b.length && a[i] === b[j]) { i++; j++ }
    else if (j < b.length && table[i][j + 1] > table[i + 1][j]) j++
    else { changed.add(i + 1); i++ }
  }
  return changed
}
