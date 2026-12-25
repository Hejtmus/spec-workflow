#!/usr/bin/env node
/**
 * Migrates a project's documents from workflow 5.x to 6.0 (WORKFLOW.md §10).
 *
 *   node bin/migrate-6.mjs <project>
 *
 * The first run writes docs/former-ids.md, a row for each prefix and statement code, for the author to fill in.
 * The next one gives every document the parts of 6.0, moves its reasons, closed findings and history to its
 * background, and writes every ID of the documents and the code in its new form. It commits nothing, and runs only
 * once, on a project whose work is committed, so that git can undo it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { analyze, codesOf, fencedBlocks, formerIds, formerPattern, formerProblems, isChangelog, isClosedFinding, isFrozenRfc, linesOf, nowOf, outsideNames, readDocument, slug, withoutFormerIds } from '../tools/check-docs.mjs'

const FORMER_IDS = 'docs/former-ids.md'
const GENERATED = /^docs\/(WORKFLOW\.md|MAP\.md|former-ids\.md|templates\/|tools\/)|(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/
const HISTORY = '*History.*'

// ─── Files ──────────────────────────────────────────────────────────────────

function projectFiles (root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf-8', maxBuffer: 1 << 28 })
  return [...new Set(listed.split('\0'))].filter(file => file !== '' && !GENERATED.test(file) && !isChangelog(file) && existsSync(join(root, file)))
}

function textOf (path) {
  const content = readFileSync(path)
  return content.includes(0) ? null : content.toString('utf-8')
}

/** A document's text with `\n` line endings. */
const read = (root, file) => linesOf(readFileSync(join(root, file), 'utf-8')).join('\n')

/** Writes a document with the line endings that `like` has now. */
function write (root, file, text, like = file) {
  const isWindows = existsSync(join(root, like)) && readFileSync(join(root, like), 'utf-8').includes('\r\n')
  writeFileSync(join(root, file), isWindows ? text.replaceAll('\n', '\r\n') : text)
}

const uncommitted = (root) => execFileSync('git', ['status', '--porcelain', '--', '.', `:!${FORMER_IDS}`], { cwd: root, encoding: 'utf-8' }).trim() !== ''

const isArchitecture = (file) => /^docs\/(.+\/)?architecture\/.+\.md$/.test(file)
const isDocument = (file) => file.startsWith('docs/') && file.endsWith('.md')
const isIndex = (file) => file === 'docs/README.md' || (isArchitecture(file) && basename(file) === 'README.md')

// ─── The former IDs ─────────────────────────────────────────────────────────

const listOf = (value) => (Array.isArray(value) ? value.map(String) : [])

function formerIdsSkeleton (docs) {
  const rows = docs.flatMap(({ front }) => [
    ...(front.prefix === undefined ? [] : [`| \`${front.prefix}\` | <SUBJECT> | ${front.title ?? 'flows'} |`]),
    ...listOf(front.codes).map(code => `| \`${code}\` | <SUBJECT>.<WORD> | ${front.title} |`)
  ])
  return ['---', 'type: former-ids', '---', '', '# Former IDs', '',
    'What the IDs of this project were before workflow 6.0, for the documents, commits and frozen RFCs that',
    'still name them (WORKFLOW §7.2): `PGE-14` is `COMPONENTS.PAGE-14`, and `ND22` is `COMPONENTS.D-22`.', '',
    '| Former | Now | Subject |', '| :-- | :-- | :-- |', ...rows, ''].join('\n')
}

// ─── Parts ──────────────────────────────────────────────────────────────────

/** For each line, whether it is code. */
function fencedLines (lines) {
  const fenced = lines.map(() => false)
  for (const { start, end } of fencedBlocks(lines)) fenced.fill(true, start, end + 1)
  return fenced
}

/** The lines of `lines` under each heading of `level`, by its text; `''` holds those before the first. */
function sectionsOf (lines, level) {
  const mark = `${'#'.repeat(level)} `
  const sections = new Map([['', []]])
  const fenced = fencedLines(lines)
  let current = ''
  lines.forEach((line, i) => {
    if (fenced[i] || !line.startsWith(mark)) { sections.get(current).push(line); return }
    current = line.slice(mark.length).trim()
    if (!sections.has(current)) sections.set(current, [])
  })
  return sections
}

const trimmed = (lines) => lines.join('\n').trim()
const isNothing = (text) => text === '' || text === 'None.'

/** One heading level up, outside code. */
function raised (text) {
  const lines = text.split('\n')
  const fenced = fencedLines(lines)
  return lines.map((line, i) => (fenced[i] ? line : line.replace(/^#(#{3,} )/, '$1'))).join('\n')
}

/** The entries of a section that start in bold with an ID of `category`, as `{ id, title, body }`, and the text before the first. */
function boldEntries (text, category) {
  const start = new RegExp(`^\\*\\*([A-Z]+${category}\\d+[a-z]?)[.:,] ?`)
  const entries = []
  const before = []
  const lines = text.split('\n')
  const fenced = fencedLines(lines)
  lines.forEach((line, i) => {
    const id = fenced[i] ? undefined : start.exec(line)?.[1]
    if (id !== undefined) entries.push({ id, lines: [line.replace(start, '**')] })
    else (entries.at(-1)?.lines ?? before).push(line)
  })
  return { before: trimmed(before), entries: entries.map(({ id, lines }) => ({ id, ...titled(trimmed(lines)) })) }
}

/**
 * `**A title that may wrap.** the rest` as its title, on one line, and the rest with the white space that parts them.
 * Where the bold text holds the ID alone, the title is the first sentence of the rest.
 */
function titled (text) {
  const end = text.indexOf('**', 2)
  const title = text.slice(2, end).replace(/\s+/g, ' ').replace(/\.$/, '').trim()
  const body = text.slice(end + 2).trimEnd()
  if (title !== '' || body.trimStart().startsWith(HISTORY)) return { title, body }
  const sentence = /^\s*([\s\S]+?)(?:\.(?=\s|$)|(?=\n\n)|$)/.exec(body) ?? ['', '']
  return { title: sentence[1].replace(/\s+/g, ' ').trim(), body: body.slice(sentence[0].length) }
}

/** The tables of a text, outside code, as `{ start, end }`: from the header to the line after the last row. */
function tablesOf (lines) {
  const fenced = fencedLines(lines)
  const tables = []
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i] || !lines[i].startsWith('|') || !/^\|[\s:|-]+\|$/.test(lines[i + 1] ?? '')) continue
    let end = i + 2
    while (lines[end]?.startsWith('|')) end++
    tables.push({ start: i, end })
    i = end - 1
  }
  return tables
}

/** The first table apart from the rest of the text; `head` is its header and separator. */
function tableRows (text) {
  const lines = text.split('\n')
  const [first] = tablesOf(lines)
  if (first === undefined) return { head: [], rows: [], rest: text }
  return { head: lines.slice(first.start, first.start + 2), rows: lines.slice(first.start + 2, first.end), rest: trimmed([...lines.slice(0, first.start), ...lines.slice(first.end)]) }
}

/** The findings as those open and those closed: each table apart, the text before it with it, and with the open ones while it has any. */
function sortedFindings (text) {
  const lines = text.split('\n')
  const tables = tablesOf(lines)
  const rowsOf = ({ start, end }, closed) => lines.slice(start + 2, end).filter(row => isClosedFinding(row) === closed)
  const hasOpen = tables.some(t => rowsOf(t, false).length > 0)
  const side = (closed) => {
    const kept = []
    let from = 0
    for (const t of [...tables, { start: lines.length, end: lines.length }]) {
      const rows = rowsOf(t, closed)
      const isOpen = rowsOf(t, false).length > 0 || (hasOpen && rowsOf(t, true).length === 0)
      if (closed !== isOpen) kept.push(...lines.slice(from, t.start))
      if (rows.length > 0) kept.push('', ...lines.slice(t.start, t.start + 2), ...rows, '')
      from = t.end
    }
    return trimmed(kept).replace(/\n{3,}/g, '\n\n')
  }
  const [open, closed] = [side(false), side(true)]
  return { open, closed: closed === 'None.' ? '' : closed }
}

const table = (head, rows) => (rows.length === 0 ? '' : [...head, ...rows].join('\n'))

/** The statement IDs that `text` names, a range such as `SEC-1 to SEC-4` as each statement in it. */
function statementsIn (text, codes, known) {
  const id = `(?<![A-Za-z0-9-])(${codes.join('|')})-(\\d+)(?![A-Za-z0-9])`
  const inRanges = [...text.matchAll(new RegExp(`${id}(?: to |\\.\\.|–| – )\\1-(\\d+)`, 'g'))]
    .flatMap(([, code, from, to]) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => `${code}-${Number(from) + i}`)).filter(found => known.has(found))
  return { named: [...text.matchAll(new RegExp(id, 'g'))].map(match => match[0]), inRanges }
}

const inOrder = (ids) => [...new Set(ids)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))

/** The statements a decision names where it starts: in its title, or before its reasons; or else anywhere. */
function statementsNamed ({ title, body }, codes, known) {
  if (codes.length === 0) return []
  const opening = `${title} ${body.trimStart().split(/\*Why:\*|\n\n/)[0]}`
  for (const text of [opening, body]) {
    const { named, inRanges } = statementsIn(text, codes, known)
    if (named.length > 0) return inRanges.length > 0 ? inOrder([...named, ...inRanges]) : [...new Set(named)]
  }
  return []
}

/** A title without the IDs in parentheses at its end. */
const withoutTrailingIds = (title, former) => title.replace(/\s*\(([^()]*)\)$/, (whole, inside) => (inside.match(formerPattern(former)) === null ? whole : ''))
/** The anchor of `### D-22`, the heading of `ND22` in a background. */
const anchorOf = (id) => id.replace(/^[A-Z]+D(\d+)$/, 'd-$1')
const isSuperseded = (decision) => `${decision.title} ${decision.body}`.trimStart().startsWith(HISTORY) || decision.body.trimStart().startsWith(HISTORY)
const part = (name, text) => (isNothing(text) ? [] : [`## ${name}\n\n${text}`])

function decisionsPart (decisions, former, known, background) {
  const current = decisions.filter(d => !isSuperseded(d))
  if (current.length === 0) return 'None.'
  const rows = current.map(d => `| ${d.id} | ${withoutTrailingIds(d.title, former).replaceAll('|', '\\|')} | ${statementsNamed(d, [...former.codes.keys()], known).join(', ')} | [why](${background}#${anchorOf(d.id)}) |`)
  return ["Read a decision's reasons before changing a statement it names.", '', '| # | Decision | Statements | |', '| :-- | :-- | :-- | :-- |', ...rows].join('\n')
}

const scenariosPart = ({ before, entries }) => [before === 'None.' ? '' : before, ...entries.map(({ id, title, body }) => `### ${id} · ${title}\n\n${body.trim()}`.trim())].filter(Boolean).join('\n\n')

const KNOWN = new Set(['Role', 'Overview', 'Documents', 'Use cases', 'Scenarios', 'Decisions', 'Findings', 'History', 'Verification', 'Register', 'Open questions', ''])

/** A document with the parts of 5.x as the document and the background of 6.0; `null` for one that has other parts. */
function restructured (text, file, former, known) {
  const lines = text.split('\n')
  const doc = readDocument(file, text)
  const front = lines.indexOf('---', 1)
  if (doc.front === null || doc.front.conforms === false) return null
  const parts = sectionsOf(lines.slice(front + 1), 2)
  if (!parts.has('Design')) return null
  const design = sectionsOf(parts.get('Design'), 3)
  const section = (name) => trimmed(design.get(name) ?? [])
  const title = trimmed(parts.get(''))
  const background = basename(file).replace(/\.md$/, '.background.md')
  const reasons = boldEntries(section('Decisions'), 'D')
  const authored = tableRows(reasons.before)
  const findings = sortedFindings(section('Findings'))
  const scenarios = boldEntries(section('Scenarios'), 'J')
  const others = [...design].filter(([name]) => !KNOWN.has(name)).map(([name, body]) => `### ${name}\n\n${trimmed(body)}`)
  const named = (name) => (design.has(name) ? [`### ${name}\n\n${section(name) || 'None.'}`] : [])
  const hasFindings = design.has('Findings') || doc.front.type === 'architecture'
  const overview = [section(''), section('Role'), section('Overview'), ...named('Documents'), ...others, ...named('Use cases'), ...named('Open questions'),
    ...(hasFindings ? [`### Open findings\n\n${findings.open || 'None.'}`] : [])].filter(Boolean)
  const unknown = [...parts].filter(([name]) => !['', 'Design', 'Specification'].includes(name)).flatMap(([name, body]) => part(name, trimmed(body)))
  const main = [lines.slice(0, front + 1).join('\n'), title, `## Overview\n\n${overview.join('\n\n')}`, `## Specification\n\n${trimmed(parts.get('Specification') ?? []) || 'None.'}`,
    `## Decisions\n\n${decisionsPart(reasons.entries, former, known, background)}`, ...part('Scenarios', scenariosPart(scenarios)), ...unknown]
  const why = [authored.rest, ...reasons.entries.map(({ id, title, body }) => `### ${id}\n\n${title === '' ? body.trimStart() : `**${title}.**${body}`}`)].filter(Boolean).join('\n\n')
  const kept = [...part('Reasons', why), ...part('Author decisions', table(authored.head, authored.rows)), ...part('Closed findings', findings.closed),
    ...part('Verification', raised(section('Verification'))), ...part('History', raised(section('History'))), ...part('Register', section('Register'))]
  const heading = `---\ntype: background\n---\n\n${title.split('\n')[0]}: background\n\nWhy [\`${basename(file)}\`](${basename(file)}) is as it is, and how it came to be. Nothing here is normative.`
  return { main: `${main.join('\n\n')}\n`, background: kept.length === 0 ? null : { file: join(dirname(file), background), text: `${[heading, ...kept].join('\n\n')}\n` } }
}

// ─── IDs ────────────────────────────────────────────────────────────────────

const mapLines = (text, change) => text.split('\n').map(line => outsideNames(line, change)).join('\n')
const wordOf = (code) => code.split('.')[1]

/** The front matter with the present namespace and codes. */
function renameKeys (text, former) {
  if (!text.startsWith('---\n')) return text
  const end = text.indexOf('\n---', 4)
  const front = text.slice(0, end)
    .replace(/^prefix: (\w+)$/m, (line, prefix) => `namespace: ${former.prefixes.get(prefix) ?? prefix}`)
    .replace(/^codes: \[(.*)\]$/m, (line, codes) => `codes: [${codes.split(',').map(code => code.trim()).filter(Boolean).map(code => wordOf(former.codes.get(code) ?? `.${code}`)).join(', ')}]`)
  return front + text.slice(end)
}

const COLUMNS = { prefix: ['Namespace', 'prefixes'], codes: ['Codes', 'codes'], code: ['Code', 'codes'] }

/** The columns of an index's tables that list the prefixes or the codes of documents. */
function renameColumns (text, former) {
  let columns = null
  const all = text.split('\n')
  const fenced = fencedLines(all)
  return all.map((line, i) => {
    if (fenced[i] || !line.startsWith('|')) { columns = null; return line }
    const cells = line.split('|')
    if (columns === null) {
      columns = cells.map(cell => COLUMNS[cell.trim().toLowerCase()])
      return cells.map((cell, at) => (columns[at] === undefined ? cell : ` ${columns[at][0]} `)).join('|')
    }
    return cells.map((cell, at) => (columns[at] === undefined ? cell : cell.replace(/[A-Z]+/g, word => presentWord(former[columns[at][1]], word)))).join('|')
  }).join('\n')
}

const presentWord = (map, word) => (map.has(word) ? map.get(word).split('.').at(-1) : word)

/** The IDs of the document's own subject without the namespace, except where a heading defines one. */
function shortened (text, namespace) {
  if (namespace === undefined) return text
  const own = new RegExp(`(?<![A-Za-z0-9.-])${namespace}\\.([A-Z]+-\\d+[a-z]?)(?![A-Za-z0-9])`, 'g')
  const heading = new RegExp(`^(#{3,4} (?:~~)?${namespace}\\.(?:[A-Z]{2,}-\\d+|J-\\d+[a-z]) ·)(.*)$`)
  return mapLines(text, line => {
    const match = heading.exec(line)
    return match === null ? line.replace(own, '$1') : match[1] + match[2].replace(own, '$1')
  })
}

function namespaceIn (root, file, former) {
  const own = readDocument(file, read(root, file)).front
  const index = join(dirname(file), 'README.md')
  const front = own?.namespace ?? own?.prefix ?? (existsSync(join(root, index)) && isArchitecture(file) ? (({ namespace, prefix }) => namespace ?? prefix)(readDocument(index, read(root, index)).front ?? {}) : undefined)
  return former.prefixes.get(front) ?? front
}

// ─── Decisions without an ID ────────────────────────────────────────────────

const prefixOf = (docs, doc) => doc.front?.prefix ?? docs.get(join(dirname(doc.path), 'README.md'))?.front?.prefix

/** `text` with `rows` at the end of the table of its `### Register`, when it has one. */
function withRegistered (text, rows) {
  const lines = text.split('\n')
  const heading = lines.indexOf('### Register')
  const register = heading < 0 ? undefined : tablesOf(lines).find(({ start }) => start > heading)
  return register === undefined ? text : [...lines.slice(0, register.end), ...rows, ...lines.slice(register.end)].join('\n')
}

/**
 * Gives each decision that has no ID the next number of its subject, and a row in the register: a paragraph that starts in
 * bold, and that names an ID there or stands before the first decision with one. Returns the texts of the documents it
 * changed, and as `unsure` the other such paragraphs, which may belong to the decision above them.
 */
function numberDecisions (docs, former) {
  const unsure = []
  const texts = new Map([...docs].map(([file, doc]) => [file, doc.raw.join('\n')]))
  const last = (prefix) => Math.max(0, ...[...texts.values()].flatMap(text => [...text.matchAll(new RegExp(`(?<![A-Za-z0-9])${prefix}D(\\d+)`, 'g'))].map(match => Number(match[1]))))
  const changed = new Map()
  for (const [file, doc] of docs) {
    const prefix = prefixOf(docs, doc)
    const decisions = doc.headings.find(h => h.level === 3 && h.text === 'Decisions')
    if (prefix === undefined || decisions === undefined || doc.front.conforms === false) continue
    const end = doc.headings.find(h => h.line > decisions.line && h.level <= 3)?.line ?? doc.lines.length
    const numbered = doc.lines.findIndex((line, i) => i > decisions.line && i < end && new RegExp(`^\\*\\*${prefix}D\\d+`).test(line))
    const isBold = (line, i) => i > decisions.line && i < end && line.startsWith('**') && !new RegExp(`^\\*\\*${prefix}D\\d+`).test(line) && doc.lines[i - 1].trim() === ''
    const namesAnId = (i) => titled(trimmed(doc.raw.slice(i, end))).title.match(formerPattern(former)) !== null
    const isUnnumbered = (line, i) => isBold(line, i) && (numbered < 0 || i < numbered || namesAnId(i))
    for (const [i, line] of doc.lines.entries()) if (isBold(line, i) && !isUnnumbered(line, i)) unsure.push(`${file}:${i + 1}: ${titled(trimmed(doc.raw.slice(i, end))).title}`)
    if (!doc.lines.some(isUnnumbered)) continue
    let next = last(prefix)
    const rows = []
    const change = (path, text) => { texts.set(path, text); changed.set(path, text) }
    change(file, doc.raw.map((line, i) => {
      if (!isUnnumbered(doc.lines[i], i)) return line
      const id = `${prefix}D${++next}`
      rows.push(`| ${id} | ${titled(trimmed(doc.raw.slice(i, end))).title.replaceAll('|', '\\|')} | current | [\`${basename(file)}\`](${basename(file)}) |`)
      return line.replace('**', `**${id}. `)
    }).join('\n'))
    const index = join(dirname(file), 'README.md')
    if (docs.has(index)) change(index, withRegistered(texts.get(index), rows))
  }
  return { numbered: changed, unsure }
}

// ─── Links ──────────────────────────────────────────────────────────────────

const MOVED = { design: 'overview', role: 'overview', findings: 'open-findings' }
const anchorsIn = (root, file) => new Set(existsSync(join(root, file)) ? readDocument(file, read(root, file)).headings.map(h => slug(h.text.replace(/`/g, ''))) : [])

const anchorOfLine = (line) => slug(line.replace(/^#+ /, '').replace(/`/g, ''))

/** What the anchor of each heading of `docs` becomes, by file: as the migration writes the heading, with the IDs in its title short. */
const anchorsBefore = (root, docs, former) => new Map([...docs].map(([file, doc]) => {
  const namespace = namespaceIn(root, file, former)
  return [file, new Map(doc.headings.map(h => [anchorOfLine(h.text), anchorOfLine(shortened(withoutFormerIds(doc.raw[h.line], former), namespace))]))]
}))

/** Links to a heading that has a new name or moved to a background follow it (WORKFLOW §8.2). */
function relink (root, files, before) {
  const cache = new Map()
  const anchors = (file) => cache.get(file) ?? cache.set(file, anchorsIn(root, file)).get(file)
  const linkOf = (from, target) => {
    const [path, anchor] = target.split('#')
    if (path === '' && anchors(from).has(anchor)) return target
    const file = path === '' ? from.replace('.background.md', '.md') : join(dirname(from), decodeURI(path))
    if (!before.has(file) || (path !== '' && anchors(file).has(anchor))) return target
    const present = before.get(file).get(anchor)
    const inFile = file === from ? '' : path || basename(file)
    const name = [anchor, present, MOVED[anchor]].find(known => known !== undefined && anchors(file).has(known))
    if (name !== undefined) return `${inFile}#${name}`
    const background = file.replace(/\.md$/, '.background.md')
    if (present === undefined || !anchors(background).has(present)) return target
    return `${background === from ? '' : (path || basename(file)).replace(/\.md$/, '.background.md')}#${present}`
  }
  for (const file of files.filter(isDocument)) {
    const text = read(root, file)
    const linked = text.replace(/\]\(([^)\s<>]*#[^)\s]+)\)/g, (link, target) => `](${linkOf(file, target)})`)
    if (linked !== text) write(root, file, linked)
  }
}

// ─── Migration ──────────────────────────────────────────────────────────────

const formerCount = ({ codes, prefixes }) => codes.size + prefixes.size

function restructureDocuments (root, docs, former) {
  const known = new Set([...docs.values()].flatMap(doc => doc.headings.flatMap(h => /^(?:~~)?([A-Z]+-\d+) · /.exec(h.text)?.[1] ?? [])))
  const created = []
  for (const file of docs.keys()) {
    const result = restructured(read(root, file), file, former, known)
    if (result === null) continue
    write(root, file, result.main)
    if (result.background !== null) { write(root, result.background.file, result.background.text, file); created.push(result.background.file) }
  }
  return created
}

function renameDocuments (root, files, former) {
  const namespaces = new Map(files.filter(file => isArchitecture(file) || file === 'docs/README.md').map(file => [file, namespaceIn(root, file.replace('.background.md', '.md'), former)]))
  for (const file of files.filter(isDocument)) {
    const text = read(root, file)
    if (isFrozenRfc(readDocument(file, text))) continue
    const keys = renameKeys(text, former)
    const renamed = withoutFormerIds(isIndex(file) ? renameColumns(keys, former) : keys, former)
    write(root, file, namespaces.has(file) ? shortened(renamed, namespaces.get(file)) : renamed)
  }
}

/** Where a former code stands alone in a document, which only a reader can tell from a word: by code, its places. */
function bareCodes (root, files, former) {
  const codes = [...former.codes].filter(([code, now]) => wordOf(now) !== code).map(([code]) => code)
  const places = new Map()
  if (codes.length === 0) return places
  const pattern = new RegExp(`(?<![\\w.-])(${codes.join('|')})(?![\\w-])`, 'g')
  for (const file of files.filter(isDocument)) {
    const doc = readDocument(file, read(root, file))
    if (isFrozenRfc(doc)) continue
    doc.references.forEach((line, i) => { for (const [code] of line.matchAll(pattern)) places.set(code, [...(places.get(code) ?? []), `${file}:${i + 1}`]) })
  }
  return places
}

/** Writes the IDs of the code in their present form; a token that is no defined ID stays, and is reported when it looks like one. */
function renameCode (root, files, former) {
  const { statements, definitions } = analyze(join(root, 'docs'))
  const isKnown = (id) => statements.has(id) || definitions.has(id) || definitions.has(id.replace(/[a-z]$/, ''))
  const pattern = formerPattern(former)
  const identifier = former.codes.size === 0 ? null : new RegExp(`(?<![A-Za-z0-9])(${[...former.codes.keys()].join('|')})_(\\d+)(?![A-Za-z0-9])`, 'g')
  const kept = new Map()
  let changed = 0
  for (const file of files.filter(file => !file.startsWith('docs/'))) {
    const text = textOf(join(root, file))
    if (text === null) continue
    const renamed = text.replace(pattern, (...match) => {
      const id = nowOf(match.at(-1), former)
      const at = match.at(-3)
      const isIdentifier = match.at(-1).entry !== undefined && (text[at - 1] === '_' || text[at + match[0].length] === '_')
      if (isKnown(id)) return isIdentifier ? id.replace(/[.-]/g, '_') : id
      kept.set(match[0], file)
      return match[0]
    }).replace(identifier ?? /$^/, (found, code, number) => (isKnown(`${former.codes.get(code)}-${number}`) ? `${former.codes.get(code).replace('.', '_')}_${number}` : found))
    if (renamed !== text) { writeFileSync(join(root, file), renamed); changed++ }
  }
  return { changed, kept }
}

/** The front matter of the documents that declare prefixes or codes. */
const frontsOf = (root, files) => files.filter(file => isArchitecture(file) || file === 'docs/README.md').map(file => readDocument(file, read(root, file)).front).filter(front => front !== null)

function writeSkeleton (root, files, log) {
  const docs = frontsOf(root, files).map(front => ({ front }))
  writeFileSync(join(root, FORMER_IDS), formerIdsSkeleton(docs))
  log(`created  ${FORMER_IDS}`)
  log('Fill in what each prefix and code is now, in backticks: a subject, such as `COMPONENTS`, and a word of it, such as `COMPONENTS.PAGE`. Then run this again.')
}

const unmapped = (root, files, former) => [...new Set(frontsOf(root, files).flatMap(front => [
  ...[front.prefix].filter(prefix => prefix !== undefined && !former.prefixes.has(prefix)), ...codesOf({ front }).filter(code => !former.codes.has(code))
]))]

/** Why the migration cannot run now; `null` when it can. */
function obstacle (root, files) {
  const migrated = files.filter(isArchitecture).filter(file => readDocument(file, read(root, file)).front?.namespace !== undefined)
  if (migrated.length > 0) return `${migrated[0]} has a namespace already: the migration runs once. To run it again, undo the first run with git`
  if (uncommitted(root)) return 'there are changes that are not committed: commit them first, so that git can undo the migration'
  const former = readDocument(join(root, FORMER_IDS))
  const missing = unmapped(root, files, formerIds([former]))
  const empty = formerCount(formerIds([former])) === 0
  if (empty || missing.length > 0) return `${FORMER_IDS} does not say what these are now: ${missing.join(', ') || 'every row is empty'}`
  return formerProblems(former).map(({ line, message }) => `${FORMER_IDS}:${line + 1}: ${message}`)[0] ?? null
}

function migrate (root, log = console.log) {
  const files = projectFiles(root)
  if (!existsSync(join(root, FORMER_IDS))) { writeSkeleton(root, files, log); return false }
  const reason = obstacle(root, files)
  if (reason !== null) { log(reason); return false }
  const former = formerIds([readDocument(join(root, FORMER_IDS))])
  const documents = () => new Map(files.filter(isArchitecture).map(file => [file, readDocument(file, read(root, file))]).filter(([, doc]) => doc.front !== null))
  const index = new Map([['docs/README.md', readDocument('docs/README.md', read(root, 'docs/README.md'))]])
  const before = anchorsBefore(root, new Map([...documents(), ...index]), former)
  const { numbered, unsure } = numberDecisions(documents(), former)
  for (const [file, text] of numbered) write(root, file, text)
  const created = restructureDocuments(root, documents(), former)
  renameDocuments(root, [...files, ...created], former)
  relink(root, [...files, ...created], before)
  const { changed, kept } = renameCode(root, files, former)
  log(`moved    the reasons, closed findings and history of ${created.length} document(s) to their backgrounds`)
  log(`renamed  the IDs of ${changed} file(s) of code`)
  for (const file of numbered.keys()) log(`numbered decisions without an ID, or registered them, in ${file}`)
  for (const place of unsure) log(`check    is this a decision of its own, without an ID? ${place}`)
  for (const [token, file] of kept) log(`kept     ${token} in ${file}: it is no ID the documents define`)
  for (const [code, places] of bareCodes(root, [...files, ...created], former)) log(`check    ${code} stands alone in ${places.length} place(s): ${places.slice(0, 5).join(', ')}${places.length > 5 ? ', …' : ''}`)
  return true
}

function main () {
  const [project, ...rest] = process.argv.slice(2)
  if (project === undefined || rest.length > 0) { console.error('usage: migrate-6.mjs <project>'); process.exit(2) }
  const root = resolve(project)
  if (!existsSync(join(root, 'docs/README.md'))) { console.error(`${join(root, 'docs/README.md')} does not exist`); process.exit(2) }
  if (migrate(root)) console.log('\nNext:\n- node <spec-workflow>/bin/init.mjs <project> --update\n- node docs/tools/check-docs.mjs docs, then correct what it reports\n- read the diff: the script moves text and writes IDs, it does not judge either')
}

export { migrate, restructured }

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
