#!/usr/bin/env node
/**
 * Spec Workflow documentation checker (WORKFLOW.md §9). No dependencies: Node ≥ 20.
 * `analyze` also returns the statements, for check-results.mjs.
 *
 *   node docs/tools/check-docs.mjs [docsDir]
 *
 * Prints `path:line: rule: message` for every error and warning, and exits 1 when there is an error.
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, relative, dirname, resolve, basename, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const SKIPPED_DIRS = new Set(['templates', 'tools'])
const CATEGORIES = 'UDFSQJ'
const RFC_SECTIONS = ['Summary', 'Specification', 'Non-goals', 'Critique', 'Implementation', 'Files', 'Tests', 'Steps', 'Verification']
const RFC_SECTIONS_V5 = ['Summary', 'Files', 'Specification', 'Non-goals', 'Tests', 'Steps', 'Verification', 'Critique']
const PLANE_1_SECTIONS = ['Summary', 'Specification', 'Non-goals', 'Critique']
const MAX_CELL_WORDS = 35
const MAX_SENTENCE_WORDS = 35
const MAX_BULLET_WORDS = 60
const MAX_SEMICOLONS = 1
const DEFAULT_SOURCE_DIRS = ['packages', 'src', 'apps', 'lib']
const AMBIGUOUS_SOURCE_DIRS = ['test', 'tests', 'e2e']
const CODE_FILE_EXT = 'ts|tsx|mts|cts|js|jsx|mjs|cjs|svelte|vue|css|scss|less|rs|go|cpp|hpp|java|kt|rb|php|sh'
const KNOWN_JS_BRANDS = new Set([
  'node.js', 'next.js', 'nuxt.js', 'vue.js', 'react.js', 'three.js', 'd3.js', 'chart.js', 'express.js', 'nest.js',
  'solid.js', 'alpine.js', 'pdf.js', 'day.js', 'highlight.js', 'popper.js', 'moment.js', 'ember.js', 'backbone.js',
  'pixi.js', 'p5.js', 'reveal.js', 'anime.js', 'babylon.js', 'leaflet.js', 'paper.js', 'fabric.js', 'tone.js',
  'matter.js', 'phaser.js', 'preact.js', 'remix.js', 'astro.js', 'qwik.js', 'lit.js', 'htmx.js', 'stimulus.js',
  'turbo.js', 'handlebars.js', 'mustache.js', 'lodash.js', 'underscore.js', 'luxon.js', 'knex.js', 'sequelize.js',
  'prisma.js', 'mongoose.js', 'fastify.js', 'koa.js', 'hapi.js', 'sails.js', 'meteor.js', 'electron.js', 'esbuild.js',
  'rollup.js', 'parcel.js', 'vite.js'
])
const ABBREVIATIONS = /\b(e\.g|i\.e|vs|cf|approx|incl|fig|Dr|Mr|Ms)\./gi
const ETC_MID_SENTENCE = /\b(etc)\.(?=\s+[a-z])/gi
const TEST_GROUP_HEADING = /^`([^`]+)`\s+\(([^)]+)\)$/
const TEST_COLUMNS = ['title', 'given', 'when', 'then']
const PARTS = ['Overview', 'Specification', 'Decisions', 'Scenarios']
const REQUIRED_PARTS = ['Overview', 'Specification', 'Decisions']
const OVERVIEW_SECTIONS = { architecture: ['Open findings'], 'architecture-index': ['Documents'] }
const BACKGROUND_SECTIONS = ['Reasons', 'Author decisions', 'Closed findings', 'Verification', 'History', 'Register']
const BACKGROUND_SUFFIX = '.background.md'
const MAX_STATEMENT_WORDS = 200
const MAX_STATEMENTS = 25
const CRITIQUE_PARAGRAPHS = ['**Pros**', '**Cons & trade-offs**', '**Blindspots & missed edge cases**']
const KEYS = {
  workflow: { required: ['version'], optional: [] },
  'docs-index': { required: ['workflow', 'levels', 'scenario-levels'], optional: ['sources', 'audit-from', 'two-plane-from', 'landing-from', 'namespace'] },
  architecture: { required: ['title', 'codes', 'verified'], optional: ['namespace', 'conforms', 'reviewed'] },
  'architecture-index': { required: ['title', 'namespace', 'codes', 'verified'], optional: ['conforms', 'reviewed'] },
  background: { required: [], optional: [] },
  'former-ids': { required: [], optional: [] },
  'rfc-index': { required: [], optional: [] },
  map: { required: [], optional: [] },
  rfc: { required: ['number', 'title', 'status', 'commit-subject'], optional: ['commits', 'depends', 'architecture', 'sections', 'changes', 'audit', 'written-against'] }
}
const COMMIT_KEYS = new Set(['commits', 'verified', 'reviewed', 'written-against'])
const RFC_STATUSES = ['draft', 'auditing', 'implemented', 'withdrawn']
const WITH_COMMITS = ['auditing', 'implemented']
const STATEMENT_HEADING = /^(~~)?((?:[A-Z]+\.)?[A-Z]+-\d+) · (.+?)(~~)?$/
const STATE_VALUE = /^(new \((RFC-\d{4}|no RFC yet)\)|removed \(RFC-\d{4}\))$/
const TEST_FILES = /^`[^`]+`(, `[^`]+`)*$/
const TEST_UNVERIFIED = /^unverified( \(.+\))?$/
const TEST_PARTIAL = / \(unverified: .+\)$/
const CHANGE_KINDS = ['breaking', 'added', 'compatible', 'editorial']
const CHANGE = /^([A-Z]+\.[A-Z]+-\d+) (\S+)$/
const LEVEL_NAME = /^[a-z][a-z0-9-]*$/
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/
const DIAGRAM_TYPES = new Set([
  'flowchart', 'graph', 'sequenceDiagram', 'classDiagram', 'stateDiagram', 'stateDiagram-v2', 'erDiagram',
  'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment', 'journey', 'gantt', 'pie', 'mindmap',
  'timeline', 'gitGraph', 'quadrantChart', 'requirementDiagram', 'sankey-beta', 'xychart-beta', 'block-beta',
  'packet-beta', 'architecture-beta', 'kanban', 'radar-beta'
])
const FLOWCHART_DIRECTIONS = new Set(['TB', 'TD', 'BT', 'LR', 'RL'])
const SUBGRAPHS = { open: ['subgraph'], middle: {} }
const KEYWORD_BLOCKS = {
  flowchart: SUBGRAPHS,
  graph: SUBGRAPHS,
  sequenceDiagram: { open: ['alt', 'opt', 'loop', 'par', 'critical', 'break', 'rect', 'box'], middle: { else: 'alt', and: 'par', option: 'critical' } }
}
const BRACED_TYPES = new Set(['classDiagram', 'erDiagram', 'stateDiagram', 'stateDiagram-v2'])

// ─── Reporting ──────────────────────────────────────────────────────────────

function createReport () {
  const entries = []
  const add = (level) => (file, line, rule, message) => { entries.push({ level, file, line, rule, message }) }
  return { entries, error: add('error'), warning: add('warning') }
}

function printReport (report, root) {
  for (const e of report.entries) console.log(`${relative(root, e.file) || e.file}:${e.line}: ${e.level}: ${e.rule}: ${e.message}`)
  const errors = report.entries.filter(e => e.level === 'error').length
  const warnings = report.entries.length - errors
  console.log(`${errors} error(s), ${warnings} warning(s)`)
  return errors
}

// ─── Reading ────────────────────────────────────────────────────────────────

function listMarkdown (dir, top = dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return dir === top && SKIPPED_DIRS.has(name) ? [] : listMarkdown(path, top)
    return name.endsWith('.md') ? [path] : []
  }).sort()
}

/** Splits `a, "b, c", d` at the commas outside quotes. */
function splitList (inner) {
  const items = ['']
  let quote = null
  for (const char of inner) {
    if (quote === null && char === ',') { items.push(''); continue }
    if (quote === null && (char === '"' || char === "'")) quote = char
    else if (char === quote) quote = null
    items[items.length - 1] += char
  }
  return items
}

const unquoted = (value) => value.replace(/^(['"])(.*)\1$/, '$2')

/** A front matter value; `asText` keeps scalars as text, for keys that hold commits. */
function parseValue (raw, asText = false) {
  const value = raw.trim()
  if (value.startsWith('[') && value.endsWith(']')) {
    const inner = value.slice(1, -1).trim()
    return inner === '' ? [] : splitList(inner).map(item => parseValue(item, asText))
  }
  if (asText) return unquoted(value)
  if (value === 'true' || value === 'false') return value === 'true'
  if (/^-?\d+$/.test(value)) return Number(value)
  return unquoted(value)
}

/** `---` front matter of `key: value` lines; `null` when absent. */
function parseFrontMatter (lines) {
  if (lines[0] !== '---') return null
  const end = lines.indexOf('---', 1)
  if (end < 0) return null
  const data = {}
  for (const line of lines.slice(1, end)) {
    const at = line.indexOf(':')
    const key = line.slice(0, at).trim()
    if (at > 0) data[key] = parseValue(line.slice(at + 1), COMMIT_KEYS.has(key))
  }
  return { data, bodyStart: end + 1 }
}

/** Fenced code blocks as `{ language, start, end }`: the lines of the opening and the closing fence, or the end of an unclosed one. */
function fencedBlocks (lines) {
  const blocks = []
  let open = null
  lines.forEach((line, i) => {
    const fence = FENCE.exec(line)
    if (open === null && fence !== null) open = { marker: fence[1], language: fence[2].trim().split(/\s+/)[0], start: i }
    else if (open !== null && fence !== null && closes(open.marker, fence)) { blocks.push({ language: open.language, start: open.start, end: i }); open = null }
  })
  if (open !== null) blocks.push({ language: open.language, start: open.start, end: lines.length })
  return blocks
}

const insideBlock = (blocks, i) => blocks.some(b => i >= b.start && i <= b.end)

/** Lines with fenced code blocks blanked, so nothing inside them counts as structure. */
function withoutFences (lines, blocks = fencedBlocks(lines)) {
  return lines.map((line, i) => (insideBlock(blocks, i) ? '' : line))
}

/** The lines checked for references: fenced blocks blanked, except the content of diagrams (WORKFLOW §5.4). */
function withDiagrams (lines, raw, diagrams) {
  const restored = [...lines]
  for (const d of diagrams) for (let i = d.start + 1; i < d.end; i++) restored[i] = raw[i]
  return restored
}

/** CommonMark: a fence closes with the same character, at least as long, and nothing after it. */
const closes = (open, [, marker, rest]) => marker[0] === open[0] && marker.length >= open.length && rest.trim() === ''

function parseHeadings (lines) {
  return lines.flatMap((line, index) => {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    return match ? [{ level: match[1].length, text: match[2], line: index }] : []
  })
}

/** The lines of a text, whichever way they end. */
const linesOf = (text) => text.split(/\r?\n/)

function readDocument (path, text = readFileSync(path, 'utf-8')) {
  const raw = linesOf(text)
  const front = parseFrontMatter(raw)
  const bodyStart = front?.bodyStart ?? 0
  const blocks = fencedBlocks(raw)
  const lines = withoutFences(raw, blocks).map((line, i) => (i < bodyStart ? '' : line))
  const diagrams = blocks.filter(b => b.language === 'mermaid' && b.start >= bodyStart)
  return { path, raw, bodyStart, lines, references: withDiagrams(lines, raw, diagrams), diagrams, front: front?.data ?? null, headings: parseHeadings(lines) }
}

// ─── Namespaces ─────────────────────────────────────────────────────────────

const FORMER_FILE = 'former-ids.md'
const FORMER_ROW = /^\|\s*`?([A-Z]+)`?\s*\|\s*`?([A-Z]{2,}(?:\.[A-Z]{2,})?)`?\s*\|/
const NOT_IN_A_WORD = { before: '(?<![A-Za-z0-9-]|(?<!\\.)\\.)', after: '(?![A-Za-z0-9])' }
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const anyOf = (words) => [...words].sort((a, b) => b.length - a.length).map(escapeRegex).join('|')
const token = (pattern) => new RegExp(`${NOT_IN_A_WORD.before}(?:${pattern})${NOT_IN_A_WORD.after}`, 'g')
const codesOf = (doc) => (Array.isArray(doc.front?.codes) ? doc.front.codes.map(String) : [])

const ADDRESS = /\]\((?:<[^<>]*>|[^)\s]*)|[a-z][a-z0-9+.-]*:\/\/[^\s<>)\]"'`|]+|(?<=^\s*click\s+\S+\s+(?:href\s+)?)"[^"]*"/gi

/** A line changed by `change`, except the addresses in it: where links and `click` lines point, and URLs. */
function outsideAddresses (line, change) {
  let from = 0
  let out = ''
  for (const match of line.matchAll(ADDRESS)) {
    out += change(line.slice(from, match.index)) + match[0]
    from = match.index + match[0].length
  }
  return out + change(line.slice(from))
}

/** A line changed by `change`, except its addresses and the files that a `- Test:` line names. */
const outsideNames = (line, change) => (line.startsWith('- Test:') ? line.replace(/`[^`]*`|[^`]+/g, part => (part.startsWith('`') ? part : outsideAddresses(part, change))) : outsideAddresses(line, change))

/** A line without its addresses and the files of a `- Test:` line, each part on its place. */
const withoutNames = (line) => {
  let kept = ' '.repeat(line.length)
  let from = 0
  outsideNames(line, part => {
    const at = line.indexOf(part, from)
    kept = kept.slice(0, at) + part + kept.slice(at + part.length)
    from = at + part.length
    return part
  })
  return kept
}

/**
 * The IDs a project used before its namespaces, as `{ codes, prefixes }`: `PGE` → `COMPONENTS.PAGE`, `N` → `COMPONENTS`
 * (WORKFLOW §7.2). Read from the `| Former | Now |` rows of docs/former-ids.md.
 */
function formerIds (docs) {
  const former = { codes: new Map(), prefixes: new Map() }
  const doc = docs.find(d => d.front?.type === 'former-ids')
  for (const line of doc?.lines ?? []) {
    const row = FORMER_ROW.exec(line)
    if (row !== null) (row[2].includes('.') ? former.codes : former.prefixes).set(row[1], row[2])
  }
  return former
}

/** The rows of a `former-ids.md` that say nothing, or the same as another, as `{ line, message }` (WORKFLOW §7.2). */
function formerProblems (doc) {
  const seen = new Map()
  const former = new Set()
  const rows = doc.lines.map((text, line) => ({ text, line })).filter(({ text }) => text.startsWith('|')).slice(2)
  return rows.flatMap(({ text, line }) => {
    const row = FORMER_ROW.exec(text)
    if (row === null) return [{ line, message: `'${text}' is not '| <former> | <NAMESPACE> |' or '| <former> | <NAMESPACE>.<CODE> |'` }]
    if (former.has(row[1])) return [{ line, message: `${row[1]} has two rows` }]
    former.add(row[1])
    if (seen.has(row[2])) return [{ line, message: `${row[1]} and ${seen.get(row[2])} are both ${row[2]}: their numbers would collide` }]
    seen.set(row[2], row[1])
    return []
  })
}

/** The pattern of the former IDs and what each is now; `null` when the project has none. */
function formerPattern ({ codes, prefixes }) {
  const parts = [
    codes.size > 0 && `(?<code>${anyOf(codes.keys())})-(?<number>\\d+)`,
    prefixes.size > 0 && `(?<prefix>${anyOf(prefixes.keys())})(?<category>[${CATEGORIES}])(?<entry>\\d+[a-z]?)`
  ].filter(Boolean)
  return parts.length === 0 ? null : token(parts.join('|'))
}

const nowOf = (groups, { codes, prefixes }) => (groups.code !== undefined
  ? `${codes.get(groups.code)}-${groups.number}`
  : `${prefixes.get(groups.prefix)}.${groups.category}-${groups.entry}`)

/** Text with its former IDs replaced by the present ones. */
function withoutFormerIds (text, former) {
  const pattern = formerPattern(former)
  if (pattern === null) return text
  return text.split('\n').map(line => outsideNames(line, part => part.replace(pattern, (...match) => nowOf(match.at(-1), former)))).join('\n')
}

const shortPattern = (codes) => token(`((?:${anyOf([...CATEGORIES])})-\\d+[a-z]?${codes.size > 0 ? `|(?:${anyOf(codes)})-\\d+` : ''})`)

/** The lines from `start` on with the short IDs of a namespace written in full: `PAGE-14` becomes `COMPONENTS.PAGE-14` (WORKFLOW §7.1). */
function withFullIds (lines, start, namespace, codes) {
  const pattern = shortPattern(codes)
  return lines.map((line, i) => (i < start ? line : outsideNames(line, part => part.replace(pattern, `${namespace}.$1`)))).join('\n')
}

const isFrozenRfc = (doc) => doc.front?.type === 'rfc' && (doc.front.status === 'implemented' || doc.front.status === 'withdrawn' || doc.front.sections === 'legacy')

/** Whether `docsPath` at `commit` was written before the project had namespaces, and so with the former IDs. */
const predatesNamespaces = (commit, docsPath, cwd, former) => former.codes.size + former.prefixes.size > 0 && !gitSucceeds(['cat-file', '-e', `${commit}:${docsPath}/${FORMER_FILE}`], cwd)

/** `doc` with every ID in full, read as the IDs of `names`; `written` keeps the lines as they are in the file. */
function withCanonicalIds (doc, names) {
  const namespace = namespaceOf(doc, names.former)
  const text = doc.raw.join('\n')
  const canonical = isFrozenRfc(doc) || names.isFormer
    ? withoutFormerIds(text, names.former)
    : namespace === undefined || !usesShortIds(doc) ? text : withFullIds(doc.raw, doc.bodyStart, namespace, names.codesBySubject.get(namespace) ?? new Set())
  return Object.assign(doc, readDocument(doc.path, canonical), { written: doc.lines, writtenRaw: doc.raw })
}

const usesShortIds = (doc) => isArchitecture(doc) || doc.front?.type === 'background' || doc.front?.type === 'docs-index'

/** The namespace of a document: its own, that of its index, or that of the document it is the background of. */
function namespaceOf (doc, former = doc.names?.former) {
  const owner = doc.of ?? doc
  const front = owner.front?.namespace === undefined && owner.front?.prefix === undefined ? owner.index?.front : owner.front
  return front?.namespace ?? former?.prefixes.get(front?.prefix) ?? front?.prefix
}

/** What the IDs of a project are made of: the codes of each namespace, the former IDs, and whether `docs` are written with those. */
function namesOf (docs, former, isFormer = false) {
  const codesBySubject = new Map()
  for (const doc of docs.filter(isArchitecture)) {
    const namespace = namespaceOf(doc, former)
    if (namespace !== undefined) codesBySubject.set(namespace, new Set([...(codesBySubject.get(namespace) ?? []), ...codesOf(doc)]))
  }
  const namespaces = new Set([...codesBySubject.keys(), ...docs.map(doc => doc.front?.namespace).filter(Boolean)])
  return { codesBySubject, namespaces, former, isFormer }
}

/** The codes a document declares, in full: `COMPONENTS.PAGE`. */
const fullCodes = (doc) => codesOf(doc).map(code => (doc.names?.isFormer ? doc.names.former.codes.get(code) ?? code : `${namespaceOf(doc)}.${code}`))

/** Any word before a declared code or a category: `WRONG.SECRET-1`, `WRONG.D-1`. */
const foreignPattern = ({ codesBySubject }) => {
  const codes = new Set([...codesBySubject.values()].flatMap(own => [...own]))
  return token(`([A-Z]{2,})\\.(?:${anyOf([...codes, ...CATEGORIES])})-\\d+[a-z]?`)
}

const unknownNamespaces = (line, pattern, { namespaces }) => [...line.matchAll(pattern)].filter(match => !namespaces.has(match[1])).map(match => match[0])

/** An ID outside its subject is written in full, and never as it was before the namespaces (WORKFLOW §7). */
function checkWrittenIds (doc, names, defined, report) {
  if (isFrozenRfc(doc) || names.isFormer) return
  const own = usesShortIds(doc) ? names.codesBySubject.get(namespaceOf(doc)) ?? new Set() : new Set()
  const others = new Map()
  for (const [namespace, codes] of names.codesBySubject) for (const code of codes) if (!own.has(code)) others.set(code, [...(others.get(code) ?? []), namespace])
  const lines = withDiagrams(doc.written, doc.writtenRaw, doc.diagrams)
  const bare = others.size === 0 ? null : token(`(${anyOf(others.keys())})-\\d+`)
  const entry = doc.front?.type === 'rfc' || (doc.front?.type === 'docs-index' && namespaceOf(doc) === undefined) ? token(`[${CATEGORIES}]-\\d+[a-z]?`) : null
  const former = formerPattern(names.former)
  const foreign = foreignPattern(names)
  lines.forEach((text, i) => {
    const line = withoutNames(text)
    for (const found of unknownNamespaces(line, foreign, names)) report.error(doc.path, i + 1, 'id', `${found} is in no namespace of the project (WORKFLOW §7.1)`)
    const seen = new Set()
    if (former !== null) {
      for (const match of line.matchAll(former)) {
        if (own.has(match.groups.code)) continue
        seen.add(match.index)
        report.error(doc.path, i + 1, 'id', `${match[0]} is a former ID: write ${nowOf(match.groups, names.former)} (WORKFLOW §7.2)`)
      }
    }
    if (entry !== null) for (const [found] of line.matchAll(entry)) report.warning(doc.path, i + 1, 'id', `${found} has no namespace: if it is an ID, write the namespace of the document that defines it, a dot, and ${found} (WORKFLOW §7.1)`)
    if (bare === null) return
    for (const match of line.matchAll(bare)) {
      if (seen.has(match.index)) continue
      const full = others.get(match[1]).map(namespace => `${namespace}.${match[0]}`)
      const known = full.filter(defined)
      report.error(doc.path, i + 1, 'id', `${match[0]} has no namespace: write ${(known.length > 0 ? known : full).join(' or ')} (WORKFLOW §7.1)`)
    }
  })
}

// ─── Front matter ───────────────────────────────────────────────────────────

function checkKeys (doc, report) {
  const spec = KEYS[doc.front.type]
  if (spec === undefined) return report.error(doc.path, 1, 'front-matter', `unknown type '${doc.front.type}'`)
  const allowed = new Set(['type', ...spec.required, ...spec.optional])
  for (const key of Object.keys(doc.front)) if (!allowed.has(key)) report.error(doc.path, 1, 'front-matter', `unknown key '${key}' for type ${doc.front.type}`)
  const relaxed = doc.front.conforms === false ? ['title'] : spec.required
  for (const key of relaxed) if (doc.front[key] === undefined) report.error(doc.path, 1, 'front-matter', `missing key '${key}'`)
}

function checkNamespace (doc, report) {
  if (doc.front.namespace !== undefined && !/^[A-Z]{2,}$/.test(doc.front.namespace)) report.error(doc.path, 1, 'front-matter', 'namespace must be a word in capital letters')
}

function checkArchitectureKeys (doc, report) {
  const inDirectory = doc.index !== undefined
  if (inDirectory && doc.front.namespace !== undefined) report.error(doc.path, 1, 'front-matter', 'a document in a directory takes its namespace from the index; remove `namespace`')
  if (!inDirectory && doc.front.type === 'architecture' && doc.front.conforms !== false && doc.front.namespace === undefined) report.error(doc.path, 1, 'front-matter', "missing key 'namespace'")
  checkNamespace(doc, report)
  if (doc.front.codes !== undefined && (!Array.isArray(doc.front.codes) || doc.front.codes.some(c => !/^[A-Z]{2,}$/.test(c)))) report.error(doc.path, 1, 'front-matter', 'codes must be a list of words in capital letters, of two letters or more')
  if (doc.front.conforms !== undefined && doc.front.conforms !== false) report.error(doc.path, 1, 'front-matter', 'conforms may only be false')
}

function checkRfcKeys (doc, report) {
  const f = doc.front
  if (!RFC_STATUSES.includes(f.status)) report.error(doc.path, 1, 'rfc', `status must be one of ${RFC_STATUSES.join(', ')}`)
  if (WITH_COMMITS.includes(f.status) && !(Array.isArray(f.commits) && f.commits.length > 0)) report.error(doc.path, 1, 'rfc', 'an auditing or implemented RFC lists its commits')
  if (f.sections !== undefined && f.sections !== 'legacy') report.error(doc.path, 1, 'rfc', 'sections may only be legacy')
  const expected = Number(basename(doc.path).slice(0, 4))
  if (f.number !== expected) report.error(doc.path, 1, 'rfc', `number ${f.number} does not match the file name (${expected})`)
}

function checkFrontMatter (doc, report) {
  if (doc.front === null) return report.error(doc.path, 1, 'front-matter', 'missing front matter')
  checkKeys(doc, report)
  if (doc.front.type === 'architecture' || doc.front.type === 'architecture-index') checkArchitectureKeys(doc, report)
  if (doc.front.type === 'rfc') checkRfcKeys(doc, report)
  if (doc.front.type === 'docs-index') checkNamespace(doc, report)
  if (doc.front.type === 'background' && doc.of === undefined) report.error(doc.path, 1, 'layout', `${basename(doc.path).replace(BACKGROUND_SUFFIX, '.md')} is missing: a background belongs to the document it is named after (WORKFLOW §5.2)`)
}

function checkUniqueDeclarations (docs, report) {
  const seen = new Map()
  const claim = (kind, value, doc) => {
    const key = `${kind}:${value}`
    if (seen.has(key)) report.error(doc.path, 1, 'front-matter', `${kind} ${value} is also declared by ${seen.get(key)}`)
    else seen.set(key, relative(dirname(doc.path), doc.path))
  }
  for (const doc of docs) {
    if (doc.front?.namespace !== undefined) claim('namespace', doc.front.namespace, doc)
    if (doc.front?.namespace !== undefined || doc.index !== undefined) for (const code of fullCodes(doc)) claim('code', code, doc)
  }
}

/** The `levels` of docs/README.md (WORKFLOW §6.2); `null` when there is none to check against. */
function declaredLevels (docs, report) {
  const index = docs.find(d => d.front?.type === 'docs-index')
  const levels = index?.front?.levels
  if (levels === undefined) return null
  if (!Array.isArray(levels) || levels.length === 0 || levels.some(l => !LEVEL_NAME.test(String(l)))) {
    report.error(index.path, 1, 'front-matter', 'levels must be a non-empty list of lowercase level names')
    return null
  }
  return levels.map(String)
}

/** The `audit-from` of docs/README.md (WORKFLOW §8.2); `null` when audits are not checked. */
function auditFrom (docs, report) {
  const index = docs.find(d => d.front?.type === 'docs-index')
  if (index === undefined) return null
  const from = index.front['audit-from']
  if (from === undefined) { report.warning(index.path, 1, 'front-matter', 'audit-from is not set: the audits of implemented RFCs are not checked (WORKFLOW §8.2)'); return null }
  if (!Number.isInteger(from) || from < 1) { report.error(index.path, 1, 'front-matter', 'audit-from must be an RFC number'); return null }
  return from
}

/** The `two-plane-from` of docs/README.md (WORKFLOW §8.1); `null` when Two-Plane RFC enforcement is not set. */
function twoPlaneFrom (docs, report) {
  const index = docs.find(d => d.front?.type === 'docs-index')
  if (index === undefined) return null
  const from = index.front['two-plane-from']
  if (from === undefined) { report.warning(index.path, 1, 'front-matter', 'two-plane-from is not set: Two-Plane RFC structure and readability are not checked (WORKFLOW §8.1)'); return null }
  if (!Number.isInteger(from) || from < 1) { report.error(index.path, 1, 'front-matter', 'two-plane-from must be an RFC number'); return null }
  return from
}

/** The `landing-from` of docs/README.md (WORKFLOW §8.2); `null` when no RFC has to name what it was written against. */
function landingFrom (docs, report) {
  const index = docs.find(d => d.front?.type === 'docs-index')
  if (index === undefined) return null
  const from = index.front['landing-from']
  if (from === undefined) { report.warning(index.path, 1, 'front-matter', 'landing-from is not set: nothing checks that the changes of an RFC reached the documents (WORKFLOW §8.2)'); return null }
  if (!Number.isInteger(from) || from < 1) { report.error(index.path, 1, 'front-matter', 'landing-from must be an RFC number'); return null }
  return from
}

/** The `scenario-levels` of docs/README.md (WORKFLOW §5.4); `null` when statements are not checked against scenarios. */
function scenarioLevels (docs, levels, report) {
  const index = docs.find(d => d.front?.type === 'docs-index')
  if (index === undefined) return null
  const declared = index.front['scenario-levels']
  if (declared === undefined) return null
  if (!Array.isArray(declared) || declared.some(l => !(levels ?? []).includes(String(l)))) { report.error(index.path, 1, 'front-matter', 'scenario-levels must be a list of levels from levels'); return null }
  return declared.map(String)
}

function checkWorkflowVersion (docs, report) {
  const workflow = docs.find(d => d.front?.type === 'workflow')
  const index = docs.find(d => d.front?.type === 'docs-index')
  if (index === undefined) return report.error(docs[0]?.path ?? '.', 1, 'layout', 'docs/README.md with type docs-index is missing')
  if (workflow === undefined) return report.error(index.path, 1, 'layout', 'docs/WORKFLOW.md is missing')
  if (String(index.front.workflow) !== String(workflow.front.version)) report.error(index.path, 1, 'front-matter', `workflow ${index.front.workflow} does not match WORKFLOW.md ${workflow.front.version}`)
}

// ─── Structure ──────────────────────────────────────────────────────────────

const childrenOf = (doc, parent, level) => {
  const end = doc.headings.find(h => h.line > parent.line && h.level <= parent.level)?.line ?? doc.lines.length
  return doc.headings.filter(h => h.line > parent.line && h.line < end && h.level === level)
}

const sectionLines = (doc, heading) => {
  const end = doc.headings.find(h => h.line > heading.line && h.level <= heading.level)?.line ?? doc.lines.length
  return { start: heading.line + 1, end, lines: doc.lines.slice(heading.line + 1, end) }
}

/** The sections of `found` stand in the order of `expected`, and those of `required` are there. */
function checkInOrder (doc, found, expected, where, report, required = expected) {
  const names = found.map(h => h.text)
  let cursor = -1
  for (const twice of found.filter((h, i) => names.indexOf(h.text) < i && expected.includes(h.text))) report.error(doc.path, twice.line + 1, 'structure', `${where}: '${twice.text}' stands twice`)
  for (const name of expected) {
    const at = names.indexOf(name)
    if (at < 0 && !required.includes(name)) continue
    if (at < 0) report.error(doc.path, (found[0]?.line ?? 0) + 1, 'structure', `${where}: missing section '${name}'`)
    else if (at < cursor) report.error(doc.path, found[at].line + 1, 'structure', `${where}: '${name}' is out of order (expected ${expected.join(', ')})`)
    else cursor = at
  }
}

function checkTitle (doc, report) {
  const titles = doc.headings.filter(h => h.level === 1)
  if (titles.length !== 1) report.error(doc.path, (titles[1]?.line ?? 0) + 1, 'structure', `exactly one # title expected, found ${titles.length}`)
}

const partsOf = (doc) => Object.fromEntries(doc.headings.filter(h => h.level === 2).reverse().map(p => [p.text, p]))

/** The `##` parts of an architecture document (WORKFLOW §5.1). */
function checkParts (doc, report) {
  checkTitle(doc, report)
  const parts = doc.headings.filter(h => h.level === 2)
  const critique = parts.find(p => p.text === 'Critique')
  if (critique !== undefined) report.error(doc.path, critique.line + 1, 'structure', 'an architecture document holds no ## Critique: critiques live in RFCs (WORKFLOW §5.1)')
  for (const part of parts.filter(p => p !== critique && !PARTS.includes(p.text))) {
    const hint = BACKGROUND_SECTIONS.includes(part.text) ? `it belongs in ${basename(backgroundPathOf(doc))} (WORKFLOW §5.2)` : `the parts are ${PARTS.join(', ')} (WORKFLOW §5.1)`
    report.error(doc.path, part.line + 1, 'structure', `unknown part ## ${part.text}: ${hint}`)
  }
  checkInOrder(doc, parts, PARTS, 'parts', report, REQUIRED_PARTS)
  return partsOf(doc)
}

function checkStructure (doc, report) {
  const parts = checkParts(doc, report)
  if (parts.Overview !== undefined) checkInOrder(doc, childrenOf(doc, parts.Overview, 3), OVERVIEW_SECTIONS[doc.front.type], 'Overview', report)
  return parts
}

/** The sections of a background document, each left out when it has nothing to say (WORKFLOW §5.2). */
function checkBackground (doc, report) {
  checkTitle(doc, report)
  const sections = doc.headings.filter(h => h.level === 2)
  for (const section of sections.filter(s => !BACKGROUND_SECTIONS.includes(s.text))) {
    report.error(doc.path, section.line + 1, 'structure', `unknown section ## ${section.text}: a background has ${BACKGROUND_SECTIONS.join(', ')} (WORKFLOW §5.2)`)
  }
  checkInOrder(doc, sections, BACKGROUND_SECTIONS, 'background', report, [])
}

const hasImplementationSection = (doc) => doc.headings.some(h => h.level === 2 && h.text === 'Implementation')

function isTwoPlaneRfc (doc, from) {
  if (doc.front.sections === 'legacy') return false
  return (from !== null && Number.isInteger(doc.front.number) && doc.front.number >= from) || hasImplementationSection(doc)
}

function checkRfcSections (doc, twoPlane, report) {
  const expected = twoPlane ? RFC_SECTIONS : RFC_SECTIONS_V5
  const found = doc.headings.filter(h => h.level === 2)
  if (found.map(h => h.text).join('|') !== expected.join('|')) report.error(doc.path, (found[0]?.line ?? 0) + 1, 'structure', `## sections must be exactly ${expected.join(', ')}`)
}

function checkRfcCritique (doc, report) {
  const critique = doc.headings.find(h => h.level === 2 && h.text === 'Critique')
  if (critique === undefined) return
  const { lines } = sectionLines(doc, critique)
  for (const paragraph of CRITIQUE_PARAGRAPHS) if (!lines.some(l => l.trim() === paragraph)) report.error(doc.path, critique.line + 1, 'critique', `the Critique lacks ${paragraph}`)
}

// ─── Statements ─────────────────────────────────────────────────────────────

function statementFields (doc, heading) {
  const { lines, start } = sectionLines(doc, heading)
  const field = (name) => {
    const at = lines.findIndex(l => l.startsWith(`- ${name}:`))
    return at < 0 ? undefined : { value: lines[at].slice(name.length + 3).trim(), line: start + at }
  }
  return { test: field('Test'), state: field('State'), level: field('Level') }
}

/** The `- Test:` value (WORKFLOW §6.1) as `{ kind, files }`, or `null` when it has none of the forms. */
function parseTest (value) {
  if (value === 'none yet') return { kind: 'none yet', files: [] }
  if (TEST_UNVERIFIED.test(value)) return { kind: 'unverified', files: [] }
  const list = value.replace(TEST_PARTIAL, '')
  if (!TEST_FILES.test(list)) return null
  return { kind: 'files', files: [...list.matchAll(/`([^`]+)`/g)].map(m => m[1]) }
}

const stateOf = (state) => state?.value.startsWith('removed') ? 'removed' : state?.value.startsWith('new') ? 'new' : 'current'

/** A statement ID as a whole token: `SEC-1` matches in `SEC-1:` but not in `SEC-12`. */
const idToken = (id) => new RegExp(`(?<![A-Za-z0-9-])${id.replace('.', '[._]').replaceAll('-', '[-_]')}(?![0-9])`)

const isFile = (path) => existsSync(path) && statSync(path).isFile()

/** The statement's normative text: its body without the `Test:`, `State:` and `Level:` lines, whitespace collapsed. */
function statementText (doc, heading) {
  const { start, end } = sectionLines(doc, heading)
  return collapse(withoutLinkTargets(doc.raw.slice(start, end).filter(line => !/^- (Test|State|Level):/.test(line))))
}

/** Where a link points is not what a statement says, and changes when a document moves. */
const withoutLinkTargets = (lines) => lines.map(line => line.replace(/\]\((?:<[^<>]*>|[^)\s]*)\)/g, ']'))

/** The words of a statement a reader reads: without its code blocks and its `Test:`, `State:` and `Level:` lines (WORKFLOW §6.1). */
function statementWords (doc, heading) {
  const { lines } = sectionLines(doc, heading)
  return lines.filter(line => !/^- (Test|State|Level):/.test(line)).join(' ').split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length
}

function checkTestLine (doc, heading, id, test, state, report) {
  if (test === undefined || test.value === '') return report.error(doc.path, heading.line + 1, 'statement', `${id} has no '- Test:' line`)
  const parsed = parseTest(test.value)
  if (parsed === null) report.error(doc.path, test.line + 1, 'statement', `${id}: '- Test: ${test.value}' is none of the forms in WORKFLOW §6.1`)
  if (parsed?.kind === 'none yet' && stateOf(state) !== 'new') report.error(doc.path, test.line + 1, 'statement', "'none yet' is only for a statement with State new")
  return parsed
}

/** Each named test file exists and carries the statement's ID (WORKFLOW §6.2). */
function checkTestFiles (doc, statement, testLine, root, report) {
  for (const file of statement.test.files) {
    const path = join(root, file)
    if (!isFile(path)) report.error(doc.path, testLine + 1, 'test', `${file} does not exist`)
    else if (!idToken(statement.id).test(readFileSync(path, 'utf-8'))) report.error(doc.path, testLine + 1, 'test', `${file} has no test carrying ${statement.id}`)
  }
}

const WANTED_LEVELS = /^(.*?)\s*\(wanted ([^:)]+): [^)]+\)$/
const levelNames = (text) => text.split(',').map(name => name.trim())

/** The required and wanted levels of a `- Level:` line (WORKFLOW §6.1), each one declared in docs/README.md. */
function checkLevelLine (doc, heading, id, level, declared, report) {
  if (level === undefined || level.value === '') { report.error(doc.path, heading.line + 1, 'statement', `${id} has no '- Level:' line`); return { levels: [], wanted: [] } }
  const match = WANTED_LEVELS.exec(level.value)
  const levels = levelNames(match?.[1] ?? level.value)
  const wanted = match === null ? [] : levelNames(match[2])
  for (const name of wanted.filter(w => levels.includes(w))) report.error(doc.path, level.line + 1, 'statement', `${id}: level ${name} is both required and wanted`)
  for (const name of [...levels, ...wanted]) {
    if (!LEVEL_NAME.test(name)) report.error(doc.path, level.line + 1, 'statement', `${id}: '${name}' is not a level name`)
    else if (declared !== null && !declared.includes(name)) report.error(doc.path, level.line + 1, 'statement', `${id}: level ${name} is not declared in docs/README.md levels`)
  }
  return { levels, wanted }
}

/** The code of a statement ID, in full: `COMPONENTS.PAGE` of `COMPONENTS.PAGE-14`. */
const codeOf = (id) => id.slice(0, id.lastIndexOf('-'))

function checkStatement (doc, heading, context, report) {
  const match = STATEMENT_HEADING.exec(heading.text)
  if (match === null) return report.error(doc.path, heading.line + 1, 'statement', `'${heading.text}' is not '<CODE>-<n> · <title>'`)
  const [, struckOpen, id, title] = match
  if (!fullCodes(doc).includes(codeOf(id))) report.error(doc.path, heading.line + 1, 'statement', `code ${codeOf(id)} is not declared in codes`)
  if (doc.written !== undefined && !doc.written[heading.line].includes(id)) report.error(doc.path, heading.line + 1, 'statement', `the heading of a statement has its ID in full: write ${id} (WORKFLOW §7.1)`)
  const words = statementWords(doc, heading)
  if (words > MAX_STATEMENT_WORDS && !heading.text.startsWith('~~')) report.warning(doc.path, heading.line + 1, 'size', `${id} has ${words} words (max ${MAX_STATEMENT_WORDS}, without code): split it, or state its cases as a table (WORKFLOW §6.1)`)
  const { test, state, level } = statementFields(doc, heading)
  if (state !== undefined && !STATE_VALUE.test(state.value)) report.error(doc.path, state.line + 1, 'statement', `invalid State '${state.value}'`)
  if ((struckOpen !== undefined) !== (stateOf(state) === 'removed')) report.error(doc.path, heading.line + 1, 'statement', 'a removed statement is struck through, and only a removed one')
  const statement = { id, title, doc, line: heading.line, state: stateOf(state), text: statementText(doc, heading), test: checkTestLine(doc, heading, id, test, state, report), levels: [], wanted: [] }
  if (statement.state !== 'removed') Object.assign(statement, checkLevelLine(doc, heading, id, level, context.levels, report))
  if (statement.test?.kind === 'files' && statement.state !== 'removed') checkTestFiles(doc, statement, test.line, context.root, report)
  return statement
}

function checkSpecification (doc, specification, context, report) {
  const statements = doc.headings.filter(h => h.level === 4 && h.line > specification.line && h.line < sectionLines(doc, specification).end)
  const { lines } = sectionLines(doc, specification)
  if (statements.length === 0 && !lines.some(l => l.trim() === 'None.')) report.error(doc.path, specification.line + 1, 'statement', "a Specification without statements says 'None.'")
  for (const stray of doc.headings.filter(h => h.level === 4 && STATEMENT_HEADING.test(h.text) && !statements.includes(h))) report.error(doc.path, stray.line + 1, 'statement', `${STATEMENT_HEADING.exec(stray.text)[2]} is outside ## Specification (WORKFLOW §5.1)`)
  const kept = statements.filter(h => !h.text.startsWith('~~'))
  if (kept.length > MAX_STATEMENTS) report.warning(doc.path, specification.line + 1, 'size', `${kept.length} statements (max ${MAX_STATEMENTS}): split the document by subject into a directory (WORKFLOW §5.1)`)
  return statements.map(h => checkStatement(doc, h, context, report)).filter(s => s !== undefined)
}

// ─── Diagrams ───────────────────────────────────────────────────────────────

const isMermaidComment = (line) => line.startsWith('%%')

/** The diagram's lines after its `---` configuration, with line numbers, without blanks and comments. */
function diagramLines (doc, diagram) {
  const lines = doc.raw.slice(diagram.start + 1, diagram.end).map((text, i) => ({ text: text.trim(), line: diagram.start + 1 + i }))
  const configEnd = lines[0]?.text === '---' ? lines.findIndex((l, i) => i > 0 && l.text === '---') : -1
  return lines.slice(configEnd + 1).filter(l => l.text !== '' && !isMermaidComment(l.text))
}

const firstWord = (text) => text.split(/[\s;]+/)[0]

/** The diagram type and, for a flowchart, its direction (WORKFLOW §5.4); `null` when the declaration is invalid. */
function checkDeclaration (doc, declaration, report) {
  const [type, direction] = declaration.text.replace(/;$/, '').split(/\s+/)
  if (!DIAGRAM_TYPES.has(type)) { report.error(doc.path, declaration.line + 1, 'diagram', `'${type}' is not a Mermaid diagram type`); return null }
  if ((type === 'flowchart' || type === 'graph') && direction !== undefined && !FLOWCHART_DIRECTIONS.has(direction)) report.error(doc.path, declaration.line + 1, 'diagram', `'${direction}' is not a flowchart direction`)
  return type
}

/** Blocks opened by a keyword and closed by `end`, such as `alt … else … end` and `subgraph … end`. */
function checkKeywordBlocks (doc, lines, blocks, report) {
  const open = []
  for (const { text, line } of lines) {
    const word = firstWord(text)
    if (blocks.open.includes(word)) open.push({ word, line })
    else if (word === 'end' && open.pop() === undefined) report.error(doc.path, line + 1, 'diagram', "'end' closes no block")
    else if (Object.hasOwn(blocks.middle, word) && open.at(-1)?.word !== blocks.middle[word]) report.error(doc.path, line + 1, 'diagram', `'${word}' is outside an '${blocks.middle[word]}' block`)
  }
  for (const block of open) report.error(doc.path, block.line + 1, 'diagram', `'${block.word}' is not closed with 'end'`)
}

/** Blocks opened by a line ending in `{` and closed by a line `}`, as in class, entity and state diagrams. */
function checkBracedBlocks (doc, lines, report) {
  const open = []
  for (const { text, line } of lines) {
    const unquoted = text.replace(/"[^"]*"/g, '""')
    if (unquoted.endsWith('{')) open.push(line)
    else if (unquoted === '}' && open.pop() === undefined) report.error(doc.path, line + 1, 'diagram', "'}' closes no block")
  }
  for (const line of open) report.error(doc.path, line + 1, 'diagram', "'{' is not closed with '}'")
}

const MERMAID_ENTITY = /#\w+;/g

/** In a sequence diagram `;` ends the statement, also inside the text of a message or a note (WORKFLOW §5.4). */
function checkSemicolons (doc, lines, report) {
  for (const { text, line } of lines) {
    if (text.replace(MERMAID_ENTITY, '').replace(/;$/, '').includes(';')) report.error(doc.path, line + 1, 'diagram', "';' ends a statement in a sequence diagram, so Mermaid cannot read the text after it: write ',' or '#59;'")
  }
}

/** A Mermaid diagram declares a known type, and its blocks open and close. Not a full parse (WORKFLOW §5.4). */
function checkDiagram (doc, diagram, report) {
  if (diagram.end === doc.raw.length) return report.error(doc.path, diagram.start + 1, 'diagram', 'the mermaid block is not closed')
  const [declaration, ...body] = diagramLines(doc, diagram)
  if (declaration === undefined) return report.error(doc.path, diagram.start + 1, 'diagram', 'the mermaid block is empty')
  const type = checkDeclaration(doc, declaration, report)
  if (KEYWORD_BLOCKS[type] !== undefined) checkKeywordBlocks(doc, body, KEYWORD_BLOCKS[type], report)
  if (BRACED_TYPES.has(type)) checkBracedBlocks(doc, body, report)
  if (type === 'sequenceDiagram') checkSemicolons(doc, body, report)
}

const diagramsIn = (doc, heading) => {
  const { start, end } = sectionLines(doc, heading)
  return doc.diagrams.filter(d => d.start >= start && d.start < end)
}

const VIEWS = { Placement: 'where each artifact runs', 'Testing and release': 'what each test level runs against' }

/** docs/README.md shows the system under `## System`, and each architecture index in its `Overview` (WORKFLOW §5.4). */
function checkSystemDiagram (doc, report) {
  const name = doc.front.type === 'docs-index' ? 'System' : 'Overview'
  const section = sectionOf(doc, 2, name)
  if (section === undefined && doc.front.type === 'docs-index') return report.error(doc.path, 1, 'diagram', 'docs/README.md has no ## System section with the system diagram (WORKFLOW §5.4)')
  if (section !== undefined && mapDiagramsIn(doc, section).length === 0) report.error(doc.path, section.line + 1, 'diagram', `${name} has no diagram of the system (WORKFLOW §5.4)`)
}

const saysSomething = (doc, section) => section !== undefined && (diagramsIn(doc, section).length > 0 || sectionLines(doc, section).lines.join('\n').replace(/<!--[\s\S]*?-->/g, '').trim() !== '')

/** docs/README.md says where each artifact runs and what each test level runs against, in a diagram or a sentence (WORKFLOW §5.4). */
function checkViews (doc, report) {
  for (const name of Object.keys(VIEWS)) {
    const section = sectionOf(doc, 2, name)
    if (!saysSomething(doc, section)) report.warning(doc.path, section === undefined ? 1 : section.line + 1, 'views', `docs/README.md does not say ${VIEWS[name]}: add ## ${name}, a diagram or a sentence (WORKFLOW §5.4)`)
  }
  const testing = sectionOf(doc, 2, 'Testing and release')
  if (saysSomething(doc, testing)) checkLevelsNamed(doc, testing, report)
}

/** `## Testing and release` names each level of `levels` (WORKFLOW §5.4). */
function checkLevelsNamed (doc, testing, report) {
  const { start, end } = sectionLines(doc, testing)
  const text = doc.raw.slice(start, end).join('\n').replace(/<!--[\s\S]*?-->/g, '')
  for (const level of (Array.isArray(doc.front.levels) ? doc.front.levels : []).map(String)) {
    if (!new RegExp(`\\b${level}\\b`, 'i').test(text)) report.warning(doc.path, testing.line + 1, 'views', `## Testing and release does not name the ${level} level and what it runs against (WORKFLOW §5.4)`)
  }
}

/** Each term of the `## Glossary` of docs/README.md is defined once (WORKFLOW §5.5). */
function checkGlossary (doc, report) {
  const glossary = doc.headings.find(h => h.level === 2 && h.text === 'Glossary')
  if (glossary === undefined) return
  const { start, lines } = sectionLines(doc, glossary)
  const seen = new Map()
  lines.forEach((line, i) => {
    const term = /^\|\s*\*\*(.+?)\*\*\s*\|/.exec(line)?.[1].toLowerCase()
    if (term === undefined) return
    if (seen.has(term)) report.error(doc.path, start + i + 1, 'glossary', `'${term}' is already defined at line ${seen.get(term)}`)
    else seen.set(term, start + i + 1)
  })
}

/** A diagram is never normative, so the Specification holds none (WORKFLOW §5.4). */
function checkDiagramPlacement (doc, specification, report) {
  const end = sectionLines(doc, specification).end
  for (const diagram of doc.diagrams.filter(d => d.start > specification.line && d.start < end)) {
    report.error(doc.path, diagram.start + 1, 'diagram', 'a diagram is not normative: it belongs in the Overview or a scenario, not in the Specification (WORKFLOW §5.4)')
  }
}

// ─── Maps ───────────────────────────────────────────────────────────────────

const CLICK = /^click\s+([\w.-]+)\s+(?:href\s+)?"([^"]+)"/
const FLOWCHART_STATEMENTS = new Set(['subgraph', 'end', 'click', 'classDef', 'class', 'style', 'linkStyle', 'direction'])
const LINK = /\s*<?(?:-{2,}|={2,}|-\.+-)(?:>|-)?(?:[ox](?=\s))?\s*/
const LINK_TEXT = /(?:--|==|-\.)\s+[^\s>=.-][^>]*?\s+(?:-->|---|==>|===|\.->|\.-)/g

/** The `click` links of a diagram as `{ node, target, path, line }`; `path` is `null` for a URL. */
function clicksOf (doc, diagram) {
  return diagramLines(doc, diagram).flatMap(({ text, line }) => {
    const match = CLICK.exec(text)
    return match === null ? [] : [{ node: match[1], target: match[2], line, path: isUrl(match[2]) ? null : targetPath(doc, match[2]) }]
  })
}

/** A flowchart line without its labels and node shapes: `a[A] -->|x| b((B))` becomes `a --> b`. */
function withoutLabels (text) {
  let bare = text.replace(/"[^"]*"/g, '').replace(/\|[^|]*\|/g, '').replace(/:::[\w-]+/g, '').replace(LINK_TEXT, ' --> ')
  for (let previous = null; previous !== bare;) { previous = bare; bare = bare.replace(/\[[^[\]]*\]|\([^()]*\)|\{[^{}]*\}/g, '') }
  return bare
}

const nodeIds = (segment) => segment.split('&').map(part => /^\w(?:[\w.]|-(?=\w))*/.exec(part.trim())?.[0]).filter(Boolean)

/** The edges of a flowchart as node ID pairs, and the subgraph each node is drawn in. */
function flowchartOf (doc, diagram) {
  const edges = []
  const parents = new Map()
  const open = []
  for (const { text } of diagramLines(doc, diagram).slice(1)) {
    const word = firstWord(text)
    if (word === 'subgraph') { const id = nodeIds(text.slice(word.length))[0]; if (id !== undefined) { parents.set(id, open.at(-1)); open.push(id) } continue }
    if (word === 'end') { open.pop(); continue }
    if (FLOWCHART_STATEMENTS.has(word)) continue
    const segments = withoutLabels(text).split(LINK).map(nodeIds)
    for (const id of segments.flat()) if (!parents.has(id)) parents.set(id, open.at(-1))
    segments.forEach((from, i) => { for (const a of from) for (const b of segments[i + 1] ?? []) edges.push([a, b]) })
  }
  return { edges, parents }
}

/** A node and the subgraphs around it. */
function enclosing (node, parents) {
  const chain = []
  for (let at = node; at !== undefined; at = parents.get(at)) chain.push(at)
  return chain
}

function areJoined (flowchart, a, b) {
  const [upA, upB] = [enclosing(a, flowchart.parents), enclosing(b, flowchart.parents)]
  return flowchart.edges.some(([x, y]) => (upA.includes(x) && upB.includes(y)) || (upA.includes(y) && upB.includes(x)))
}

const sectionOf = (doc, level, name) => doc.headings.find(h => h.level === level && h.text === name)

/** The diagrams of a document that belong to the map (WORKFLOW §5.4). */
function mapDiagramsOf (doc) {
  const names = { 'docs-index': ['System', 'Placement', 'Testing and release'], 'architecture-index': ['Overview'], architecture: ['Overview'] }[doc.front?.type]
  return (names ?? []).map(name => sectionOf(doc, 2, name)).filter(Boolean).flatMap(heading => mapDiagramsIn(doc, heading))
}

/** The diagrams of a section that map documents: all but those of its `### Use cases`. */
function mapDiagramsIn (doc, heading) {
  const useCases = childrenOf(doc, heading, 3).find(h => h.text === 'Use cases')
  const range = useCases === undefined ? null : sectionLines(doc, useCases)
  return diagramsIn(doc, heading).filter(d => !inRange(range, d.start))
}

/** The clicks of a map diagram whose node the diagram draws. */
function drawnClicks (doc, diagram) {
  const clicks = clicksOf(doc, diagram)
  if (!isFlowchart(doc, diagram)) return clicks
  const { parents } = flowchartOf(doc, diagram)
  return clicks.filter(click => parents.has(click.node))
}

/** The paths of the documents reached from `start` through the `click` links of the map's diagrams, `start` included. */
function reachedFrom (start, docs) {
  const reached = new Set()
  const pending = [start]
  while (pending.length > 0) {
    const path = pending.pop()
    const doc = docs.find(d => d.path === path)
    if (doc === undefined || reached.has(path)) continue
    reached.add(path)
    pending.push(...mapDiagramsOf(doc).flatMap(d => drawnClicks(doc, d)).map(click => click.path).filter(Boolean))
  }
  return reached
}

/** The diagrams that map documents (WORKFLOW §5.4): the system diagram, each index's Overview, and each other Overview that links documents. */
function mapsOf (docs) {
  const system = docs.filter(d => d.front?.type === 'docs-index').map(doc => ({ doc, name: 'system', heading: sectionOf(doc, 2, 'System') }))
  const overviews = docs.filter(d => d.front?.type === 'architecture-index' && conforms(d)).map(doc => ({ doc, name: 'Overview', heading: sectionOf(doc, 2, 'Overview') }))
  const components = docs.filter(d => d.front?.type === 'architecture' && conforms(d)).map(doc => ({ doc, name: 'component', heading: sectionOf(doc, 2, 'Overview') }))
  return [...system, ...overviews, ...components].filter(map => map.heading !== undefined)
    .map(map => ({ ...map, diagrams: mapDiagramsIn(map.doc, map.heading).filter(d => map.name !== 'component' || drawnClicks(map.doc, d).length > 0) }))
    .filter(map => map.diagrams.length > 0)
}

/** Every top-level document and index is reached from docs/README.md (WORKFLOW §5.4). */
function checkReached (docs, report) {
  const members = docs.filter(d => conforms(d) && (d.front.type === 'architecture-index' || d.index === undefined))
  for (const index of docs.filter(d => d.front?.type === 'docs-index')) {
    const reached = reachedFrom(index.path, docs)
    const at = sectionOf(index, 2, 'System')
    for (const member of members.filter(m => !reached.has(m.path))) {
      report.warning(index.path, (at?.line ?? 0) + 1, 'map', `${relative(dirname(index.path), member.path)} is not on the map: no chain of click links from docs/README.md reaches it (WORKFLOW §5.4)`)
    }
  }
}

/** Every document of a directory is on the Overview of its index (WORKFLOW §5.4). */
function checkOverviewMembers (map, docs, report) {
  const linked = new Set(map.diagrams.flatMap(d => drawnClicks(map.doc, d)).map(click => click.path))
  for (const member of docs.filter(d => d.index === map.doc && conforms(d) && !linked.has(d.path))) {
    report.warning(map.doc.path, map.heading.line + 1, 'map', `${relative(dirname(map.doc.path), member.path)} is not on the Overview diagram: no node links to it (WORKFLOW §5.4)`)
  }
}

/** Each scenario with the documents it spans: its own, and those of the statements it names, by path. */
function scenarioSpans (useCases, statements) {
  return [...useCases.values()].filter(u => isScenario(u.id)).map(scenario => {
    const docs = new Set([...(isArchitecture(scenario.doc) ? [scenario.doc] : []), ...scenario.named.map(id => statements.get(id)?.doc).filter(Boolean)])
    return { id: scenario.id, docs: [...docs].sort((a, b) => a.path.localeCompare(b.path)) }
  })
}

const pairsOf = (list) => list.flatMap((a, i) => list.slice(i + 1).map(b => [a, b]))

function checkMapEdges (map, diagram, spans, docs, report) {
  const clicks = clicksOf(map.doc, diagram).filter(c => c.path !== null)
  const leadsTo = (click, doc) => reachedFrom(click.path, docs).has(doc.path)
  const nodeOf = (doc) => (clicks.find(c => c.path === doc.path) ?? clicks.find(c => c.path === doc.index?.path) ?? clicks.find(c => leadsTo(c, doc)))?.node
  const flowchart = flowchartOf(map.doc, diagram)
  const reported = new Set()
  for (const { id, docs } of spans) {
    for (const [a, b] of pairsOf(docs)) {
      const [nodeA, nodeB] = [nodeOf(a), nodeOf(b)]
      const key = [nodeA, nodeB].sort().join(' ')
      if (nodeA === undefined || nodeB === undefined || nodeA === nodeB || reported.has(key) || areJoined(flowchart, nodeA, nodeB)) continue
      reported.add(key)
      const name = (doc) => relative(dirname(map.doc.path), doc.path)
      report.warning(map.doc.path, diagram.start + 1, 'map', `scenario ${id} joins ${name(a)} and ${name(b)}, and the ${map.name} diagram has no edge between ${nodeA} and ${nodeB}`)
    }
  }
}

const isFlowchart = (doc, diagram) => ['flowchart', 'graph'].includes(firstWord(diagramLines(doc, diagram)[0]?.text ?? ''))

/** Every document is on its map, and two documents a scenario joins are joined on it (WORKFLOW §5.4). */
function checkMaps (docs, useCases, statements, report) {
  const spans = scenarioSpans(useCases, statements)
  checkReached(docs, report)
  for (const map of mapsOf(docs)) {
    if (map.name === 'Overview') checkOverviewMembers(map, docs, report)
    for (const diagram of map.diagrams.filter(d => isFlowchart(map.doc, d))) checkMapEdges(map, diagram, spans, docs, report)
  }
}

// ─── MAP.md ─────────────────────────────────────────────────────────────────

const MAP_FILE = 'MAP.md'
const compareIds = (a, b) => a.localeCompare(b, 'en', { numeric: true })
const byPath = (a, b) => a.path.localeCompare(b.path)
const mermaidText = (text) => `"${String(text).replace(/"/g, '#quot;')}"`
const tableCell = (text) => text.replace(/\|/g, '\\|')
const fenced = (lines) => ['```mermaid', ...lines, '```']

/** The cells of a table row, by the names of its table's header row. */
function rowCells (doc, line) {
  let header = line
  while (header > 0 && doc.lines[header - 1].startsWith('|')) header--
  const cells = (i) => doc.lines[i].trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
  const values = cells(line)
  return Object.fromEntries(cells(header).map((name, i) => [name, values[i] ?? '']))
}

/** The use cases defined by table rows, as `{ id, doc, name, actors }`, by document and ID. */
function useCaseRows (useCases) {
  return [...useCases.values()].filter(u => !isScenario(u.id) && u.doc.lines[u.line].startsWith('|')).map(u => {
    const cells = rowCells(u.doc, u.line)
    return { id: u.id, doc: u.doc, name: cells['Use case'] || u.id, actors: (cells.Actors ?? '').split(',').map(a => a.trim()).filter(Boolean) }
  }).sort((a, b) => byPath(a.doc, b.doc) || compareIds(a.id, b.id))
}

function actorDiagram (actor, rows, link) {
  const docs = [...new Set(rows.map(r => r.doc))]
  return fenced([
    'flowchart LR',
    `  actor[${mermaidText(actor)}]`,
    ...docs.flatMap((doc, i) => [`  subgraph doc${i + 1} [${mermaidText(doc.front.title ?? 'Flows')}]`, ...rows.filter(r => r.doc === doc).map(r => `    ${r.id}([${mermaidText(r.name)}])`), '  end']),
    `  actor --- ${rows.map(r => r.id).join(' & ')}`,
    ...rows.map(r => `  click ${r.id} "${link(r.doc)}"`)
  ])
}

function useCasesByActor (useCases, link) {
  const rows = useCaseRows(useCases)
  const actors = [...new Set(rows.flatMap(r => r.actors))].sort((a, b) => a.localeCompare(b))
  if (actors.length === 0) return ['No use case names an actor.', '']
  return actors.flatMap(actor => [`### ${actor}`, '', ...actorDiagram(actor, rows.filter(r => r.actors.includes(actor)), link), ''])
}

function statementTable (statements, useCases, link) {
  const namedBy = (id) => [...useCases.values()].filter(u => u.named.includes(id)).map(u => u.id).sort(compareIds)
  const rows = [...statements.values()].filter(s => s.state !== 'removed').sort((a, b) => compareIds(a.id, b.id)).map(s => {
    const title = tableCell(`${s.id} · ${s.title}${s.state === 'new' ? ' (new)' : ''}`)
    return `| ${title} | ${s.levels.join(', ')} | ${namedBy(s.id).join(', ') || '—'} | [${link(s.doc)}](${encodeURI(link(s.doc))}) |`
  })
  return rows.length === 0 ? ['None.', ''] : ['| Statement | Levels | Named by | Document |', '| :-- | :-- | :-- | :-- |', ...rows, '']
}

const hasLevelGap = (statement) => statement.state === 'current' && (statement.wanted.length > 0 || statement.test?.kind !== 'files')

function levelCell (statement, level) {
  if (statement.wanted.includes(level)) return 'wanted'
  if (!statement.levels.includes(level)) return ''
  return statement.test?.kind === 'files' ? 'required' : 'unverified'
}

/** The statements below the levels that apply to them, against every level of the project (WORKFLOW §5.7). */
function levelTable (statements, levels, link) {
  const rows = [...statements.values()].filter(hasLevelGap).sort((a, b) => compareIds(a.id, b.id)).map(s =>
    `| ${tableCell(`${s.id} · ${s.title}`)} | ${levels.map(level => levelCell(s, level)).join(' | ')} | [${link(s.doc)}](${encodeURI(link(s.doc))}) |`)
  if (rows.length === 0) return ['None.', '']
  return [`| Statement | ${levels.join(' | ')} | Document |`, `| :-- | ${levels.map(() => ':--').join(' | ')} | :-- |`, ...rows, '']
}

/** Pairs of documents with the scenarios that join them, by path. */
function joinedDocuments (spans) {
  const joined = new Map()
  for (const { id, docs } of spans) {
    for (const [a, b] of pairsOf(docs)) {
      const key = `${a.path}\0${b.path}`
      if (!joined.has(key)) joined.set(key, { a, b, scenarios: [] })
      joined.get(key).scenarios.push(id)
    }
  }
  return [...joined.values()].sort((x, y) => byPath(x.a, y.a) || byPath(x.b, y.b))
}

function collaborationDiagram (spans, link) {
  const joined = joinedDocuments(spans)
  if (joined.length === 0) return ['No scenario spans two documents.', '']
  const docs = [...new Set(joined.flatMap(j => [j.a, j.b]))].sort(byPath)
  const node = (doc) => `doc${docs.indexOf(doc) + 1}`
  return [...fenced([
    'flowchart LR',
    ...docs.map(doc => `  ${node(doc)}[${mermaidText(doc.front.title)}]`),
    ...joined.map(j => `  ${node(j.a)} ---|${j.scenarios.sort(compareIds).join(', ')}| ${node(j.b)}`),
    ...docs.map(doc => `  click ${node(doc)} "${link(doc)}"`)
  ]), '']
}

/** docs/MAP.md, generated from the analysis of `docsDir` (WORKFLOW §5.7). */
function renderMap ({ statements, useCases, levels }, docsDir) {
  const link = (doc) => relative(docsDir, doc.path).split(sep).join('/')
  return [
    '---', 'type: map', '---', '', '# Map', '',
    '<!-- Generated by node docs/tools/map.mjs docs. Do not edit: check-docs reports a stale map (WORKFLOW §5.7). -->', '',
    '## Use cases by actor', '', ...useCasesByActor(useCases, link),
    '## Statements', '', ...statementTable(statements, useCases, link),
    '## Levels', '', ...levelTable(statements, levels, link),
    '## Collaboration', '', ...collaborationDiagram(scenarioSpans(useCases, statements), link)
  ].join('\n')
}

/** A committed MAP.md is what map.mjs writes (WORKFLOW §5.7). */
function checkMapFile (docs, docsDir, analysis, report) {
  const map = docs.find(d => d.path === join(docsDir, MAP_FILE))
  if (map !== undefined && map.raw.join('\n') !== renderMap(analysis, docsDir)) report.error(map.path, 1, 'map', `${MAP_FILE} is stale: run node docs/tools/map.mjs docs (WORKFLOW §5.7)`)
}

// ─── IDs ────────────────────────────────────────────────────────────────────

/** The entry IDs of `namespaces`: decisions, findings, scenarios and the other categories, in full (WORKFLOW §7). */
const idPattern = (namespaces) => `(?:${anyOf(namespaces)})\\.[${CATEGORIES}]-\\d+[a-z]?`
/** The statement IDs of `namespaces`, with a declared code or not, so that a mistyped code is found. */
const statementPattern = (namespaces) => `(?:${anyOf(namespaces)})\\.(?:[A-Z]{2,}|(?![${CATEGORIES}])[A-Z])-\\d+[a-z]*`
const baseId = (id) => id.replace(/[a-z]$/, '')

function registerRange (doc) {
  const register = sectionOf(doc, 2, 'Register')
  return register === undefined ? null : sectionLines(doc, register)
}

const inRange = (range, i) => range !== null && i >= range.start && i < range.end

/** What has the form of an entry in `doc`, as `{ id, line }`: a table row, a heading or a bold paragraph starting with the ID, outside the register. */
function entriesIn (doc, namespaces) {
  if (namespaces.size === 0) return []
  const pattern = idPattern(namespaces)
  const heading = new RegExp(`^#{3,4} (${pattern})(?: · .+)?$`)
  const row = new RegExp(`^\\|\\s*\`?(${pattern})\`?\\s*\\|`)
  const bold = new RegExp(`^(?:[-*+] )?\\*\\*(${pattern})[.,:\\s]`)
  const register = registerRange(doc)
  return doc.lines.flatMap((line, i) => {
    const id = inRange(register, i) ? undefined : (row.exec(line) ?? bold.exec(line) ?? heading.exec(line))?.[1]
    return id === undefined ? [] : [{ id, line: i }]
  })
}

/**
 * The entries `doc` defines, as `{ id, line, isPlaced }`: those in the section of their category, where an entry of the
 * same ID elsewhere is a mention, and those that stand only elsewhere (WORKFLOW §5.3).
 */
function definitionsIn (doc, namespaces) {
  const entries = entriesIn(doc, namespaces).map(entry => ({ ...entry, isPlaced: isPlaced(doc, entry) }))
  const placed = new Set(entries.filter(entry => entry.isPlaced).map(entry => entry.id))
  return entries.filter(entry => entry.isPlaced || !placed.has(entry.id))
}

const isDecision = (id) => /\.D-\d+$/.test(id)

/** The headings of `## Reasons` in a background, as `{ id, line }` (WORKFLOW §5.3). */
function reasonsIn (background) {
  const reasons = sectionOf(background, 2, 'Reasons')
  if (reasons === undefined) return []
  const range = sectionLines(background, reasons)
  return definitionsIn(background, ownNamespace(background)).filter(d => isDecision(d.id) && inRange(range, d.line) && background.lines[d.line].startsWith('#'))
}

/** Whether nothing stands under the heading on `line`. */
function isEmptySection (doc, line) {
  const { start, end } = sectionLines(doc, doc.headings.find(h => h.line === line))
  return doc.raw.slice(start, end).every(text => text.trim() === '')
}

const NO_PLACE = { main: 'the background', background: 'the document' }
const PLACES = {
  main: { D: 'Decisions', F: 'Open findings', Q: 'Open questions', J: 'Use cases', scenario: 'Scenarios' },
  background: { D: 'Reasons', U: 'Author decisions', F: 'Closed findings', S: 'Verification' }
}

const sideOf = (doc) => (doc.of === undefined ? 'main' : 'background')

/** The section in which `doc` defines entries of the category of `id` (WORKFLOW §5.3). */
const placeOf = (doc, id) => PLACES[sideOf(doc)][isUseCase(id) && isScenario(id) ? 'scenario' : id.split('.')[1][0]]

/** Whether an entry stands in the section of its category; docs/README.md has its flows under any heading. */
function isPlaced (doc, { id, line }) {
  if (!isArchitecture(doc.of ?? doc)) return true
  const part = doc.headings.findLast(h => h.line < line && h.level === 2)
  const section = doc.headings.findLast(h => h.line < line && h.level === 3 && h.line > (part?.line ?? -1))
  return [part, section].some(h => h !== undefined && h.text === placeOf(doc, id))
}

/** An entry that stands only outside the section of its category. */
function reportPlace (doc, id, line, report) {
  const place = placeOf(doc, id)
  report.error(doc.path, line + 1, 'id', `${id} belongs ${place === undefined ? `in ${NO_PLACE[sideOf(doc)]}` : `under ${place}`} (WORKFLOW §5.3)`)
}

/** A scenario is a heading with its full ID, a dot and a title: `### STORE.J-1a · Title`; nothing else is a `###` heading under `## Scenarios`. */
function checkScenarioHeadings (doc, namespaces, report) {
  const pattern = new RegExp(`^(${idPattern(namespaces)})(?![A-Za-z0-9])(.*)$`)
  const scenarios = sectionOf(doc, 2, 'Scenarios')
  const range = scenarios === undefined ? null : sectionLines(doc, scenarios)
  for (const heading of doc.headings.filter(h => h.level === 3)) {
    const [, id = '', rest] = pattern.exec(heading.text) ?? []
    const isJourney = isUseCase(id) && isScenario(id)
    if (!isJourney && !inRange(range, heading.line)) continue
    if (!isJourney || !/^ · ./.test(rest)) report.error(doc.path, heading.line + 1, 'id', `'${heading.text}' is not '<NAMESPACE>.J-<n><letter> · <title>'`)
    else if (!doc.written[heading.line].includes(id)) report.error(doc.path, heading.line + 1, 'id', `the heading of a scenario has its ID in full: write ${id} (WORKFLOW §7.1)`)
  }
}

const isOwn = (doc, id) => ownNamespace(doc).has(id.split('.')[0])
const whereIs = (doc, line) => ({ doc, line, where: `${relative(dirname(doc.path), doc.path)}:${line + 1}` })

function collectDefinitions (doc, namespaces, report, definitions) {
  const reasons = new Set(doc.of === undefined ? [] : reasonsIn(doc).map(r => r.line))
  const explained = new Set()
  for (const { id, line } of definitionsIn(doc, namespaces).filter(d => d.isPlaced)) {
    if (!isOwn(doc, id)) { if (isArchitecture(doc.of ?? doc) || doc.lines[line].startsWith('#')) report.error(doc.path, line + 1, 'id', `${id} is an entry of another subject: only its document defines it (WORKFLOW §7.1)`); continue }
    if (reasons.has(line)) {
      if (explained.has(id)) report.error(doc.path, line + 1, 'id', `${id} has its reasons twice`)
      explained.add(id)
      if (definitions.get(id)?.doc === doc.of) continue
    }
    if (definitions.has(id)) report.error(doc.path, line + 1, 'id', `${id} is already defined at ${definitions.get(id).where}`)
    else definitions.set(id, whereIs(doc, line))
  }
}

/** The entries of `doc` that no document defines in their place. */
function collectMisplaced (doc, namespaces, report, definitions) {
  for (const { id, line } of definitionsIn(doc, namespaces)) {
    if (definitions.has(id) || !isOwn(doc, id)) continue
    reportPlace(doc, id, line, report)
    definitions.set(id, whereIs(doc, line))
  }
}

/** Register rows are checked by checkRegister, so the mention scan skips them. */
function checkMentions (doc, pattern, known, rule, report) {
  const register = registerRange(doc)
  const lines = doc.references.map((line, i) => (inRange(register, i) ? '' : line))
  scanReferences(doc.path, lines, pattern, id => (known(id) ? null : 'is not defined'), rule, report)
}

/** Reports each token of `pattern` in `lines` for which `problemOf` returns a problem. */
function scanReferences (path, lines, pattern, problemOf, rule, report) {
  const regex = new RegExp(`(?<![A-Za-z0-9-])(${pattern})(?![A-Za-z0-9])`, 'g')
  lines.forEach((line, i) => {
    for (const [, id] of line.matchAll(regex)) {
      const problem = problemOf(id)
      if (problem !== null) report.error(path, i + 1, rule, `${id} ${problem}`)
    }
  })
}

function checkRegister (index, members, definitions, report) {
  const range = registerRange(index)
  if (range === null) return
  const listed = new Map()
  const row = new RegExp(`^\\|\\s*([A-Z]+\\.[${CATEGORIES}]-\\d+)\\s*\\|`)
  range.lines.forEach((line, i) => { const id = row.exec(line)?.[1]; if (id !== undefined) listed.set(id, range.start + i) })
  const inDirectory = new Set([...definitions].filter(([, d]) => members.includes(d.doc.of ?? d.doc)).map(([id]) => baseId(id)))
  for (const id of inDirectory) if (!listed.has(id)) report.error(index.path, range.start, 'register', `${id} is defined but not in the register`)
  for (const [id, line] of listed) if (!inDirectory.has(id)) report.error(index.path, line + 1, 'register', `${id} is in the register but not defined`)
}

// ─── Links ──────────────────────────────────────────────────────────────────

/** GitHub-style heading anchor. */
function slug (text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
}

function anchorsOf (path, cache) {
  if (!cache.has(path)) {
    const counts = new Map()
    const anchors = new Set()
    for (const h of parseHeadings(withoutFences(linesOf(readFileSync(path, 'utf-8'))))) {
      const base = slug(h.text.replace(/`/g, ''))
      const n = counts.get(base) ?? 0
      anchors.add(n === 0 ? base : `${base}-${n}`)
      counts.set(base, n + 1)
    }
    cache.set(path, anchors)
  }
  return cache.get(path)
}

const isUrl = (target) => /^[a-z]+:/i.test(target)

/** The file a relative link of `doc` points to. */
function targetPath (doc, target) {
  const file = target.split('#')[0]
  return file === '' ? doc.path : resolve(dirname(doc.path), decodeURI(file))
}

function checkTarget (doc, target, line, cache, report) {
  if (isUrl(target)) return
  const path = targetPath(doc, target)
  const anchor = target.split('#')[1]
  if (!existsSync(path)) report.error(doc.path, line + 1, 'link', `${target} does not exist`)
  else if (anchor !== undefined && path.endsWith('.md') && !anchorsOf(path, cache).has(anchor)) report.error(doc.path, line + 1, 'link', `${target}: no heading with anchor #${anchor}`)
}

/** Markdown links, and the `click` links of diagrams, resolve (WORKFLOW §5.4, §9). */
function checkLinks (doc, cache, report) {
  const link = /\[[^\]]*\]\((?:<([^<>\n]+)>|([^)\s]+))\)/g
  doc.lines.forEach((line, i) => {
    for (const [, bracketed, bare] of line.replace(/`[^`]*`/g, '').matchAll(link)) checkTarget(doc, bracketed ?? bare, i, cache, report)
  })
  for (const click of doc.diagrams.flatMap(d => clicksOf(doc, d))) checkTarget(doc, click.target, click.line, cache, report)
}

// ─── Git ────────────────────────────────────────────────────────────────────

function gitSucceeds (args, cwd) {
  try {
    execFileSync('git', args, { cwd, stdio: 'ignore' })
    return true
  } catch { return false }
}

/** 'unknown', 'outside' the history of HEAD, or 'ancestor' of it. */
function commitPlace (hash, cwd) {
  if (!gitSucceeds(['cat-file', '-e', `${hash}^{commit}`], cwd)) return 'unknown'
  return gitSucceeds(['merge-base', '--is-ancestor', hash, 'HEAD'], cwd) ? 'ancestor' : 'outside'
}

function checkCommits (doc, report) {
  for (const hash of Array.isArray(doc.front.commits) ? doc.front.commits : []) {
    const place = commitPlace(String(hash), dirname(doc.path))
    if (place === 'unknown') report.error(doc.path, 1, 'rfc', `commit ${hash} is not known to git`)
    if (place === 'outside') report.error(doc.path, 1, 'rfc', `commit ${hash} is not in the history of HEAD: squashed or rebased? (WORKFLOW §8.3)`)
  }
}

/** Every RFC is listed in the `rfc-index` of its own directory (§3). */
function checkRfcIndex (docs, report) {
  const indexes = docs.filter(d => d.front?.type === 'rfc-index')
  for (const rfc of docs.filter(d => d.front?.type === 'rfc')) {
    const index = indexes.find(i => dirname(i.path) === dirname(rfc.path))
    if (index === undefined) report.error(rfc.path, 1, 'rfc', 'README.md with type rfc-index is missing in this directory')
    else if (!index.lines.join('\n').includes(`(${basename(rfc.path)})`)) report.error(index.path, 1, 'rfc', `${basename(rfc.path)} is not listed`)
  }
}

/** RFC numbers are one sequence across every RFC directory of the project (§3). */
function checkRfcNumbers (docs, report) {
  const seen = new Map()
  for (const rfc of docs.filter(d => d.front?.type === 'rfc' && Number.isInteger(d.front.number))) {
    const other = seen.get(rfc.front.number)
    if (other === undefined) seen.set(rfc.front.number, rfc)
    else report.warning(rfc.path, 1, 'rfc', `number ${rfc.front.number} is also used by ${relative(dirname(rfc.path), other.path)}`)
  }
}

// ─── Orchestration ──────────────────────────────────────────────────────────

const backgroundPathOf = (doc) => doc.path.replace(/\.md$/, BACKGROUND_SUFFIX)

/** Attaches each background to its document, and each directory document to its index, so they take its namespace. */
function linkDocuments (docs) {
  for (const doc of docs.filter(d => d.front?.type === 'background')) {
    doc.of = docs.find(d => isArchitecture(d) && backgroundPathOf(d) === doc.path)
    if (doc.of !== undefined) doc.of.background = doc
  }
  const indexes = docs.filter(d => d.front?.type === 'architecture-index')
  for (const doc of docs) {
    if (doc.front?.type !== 'architecture') continue
    doc.index = indexes.find(i => dirname(i.path) === dirname(doc.path))
  }
  return indexes
}

const isArchitecture = (doc) => doc.front?.type === 'architecture' || doc.front?.type === 'architecture-index'
const conforms = (doc) => isArchitecture(doc) && doc.front.conforms !== false
const isUnstructured = (doc) => isArchitecture(doc.of ?? doc) && !conforms(doc.of ?? doc)
const hasCheckedDiagrams = (doc) => doc.front !== null && doc.front.type !== 'workflow' && !isUnstructured(doc)

/** Statements of the conforming documents, by ID: `{ id, doc, line, state, test }`. */
function checkArchitecture (docs, context, report) {
  const statements = new Map()
  for (const doc of docs.filter(conforms)) {
    const parts = checkStructure(doc, report)
    if (parts.Specification === undefined) continue
    checkDiagramPlacement(doc, parts.Specification, report)
    if (doc.front.type === 'architecture-index') checkSystemDiagram(doc, report)
    for (const s of checkSpecification(doc, parts.Specification, context, report)) {
      if (statements.has(s.id)) report.error(doc.path, s.line + 1, 'statement', `${s.id} is already defined in ${relative(dirname(doc.path), statements.get(s.id).doc.path)}`)
      else statements.set(s.id, s)
    }
  }
  for (const doc of docs.filter(d => d.front?.type === 'background' && !isUnstructured(d))) checkBackground(doc, report)
  for (const doc of docs.filter(d => isArchitecture(d) && !conforms(d))) report.warning(doc.path, 1, 'conforms', 'not yet restructured (conforms: false)')
  return statements
}

/** The documents that define entries: the conforming architecture documents, and docs/README.md for its flows (WORKFLOW §5.4). */
const definesEntries = (doc) => conforms(doc.of ?? doc) || doc.front?.type === 'docs-index'

const ownNamespace = (doc) => new Set([namespaceOf(doc)].filter(Boolean))

/** Every decision of a document has its reasons in the background (WORKFLOW §5.3). */
function checkReasons (doc, definitions, report) {
  const reasons = new Map(doc.background === undefined ? [] : reasonsIn(doc.background).map(d => [d.id, d.line]))
  for (const [id, line] of reasons) if (isEmptySection(doc.background, line)) report.error(doc.background.path, line + 1, 'id', `${id} has a heading and no reasons (WORKFLOW §5.3)`)
  for (const [id, d] of definitions) {
    if (d.doc === doc && isDecision(id) && !reasons.has(id)) report.error(doc.path, d.line + 1, 'id', `${id} has no reasons: add ### ${id.split('.')[1]} under ## Reasons of ${basename(backgroundPathOf(doc))} (WORKFLOW §5.3)`)
  }
}

/** Whether a row of findings says that its finding is over: marked *History.*, or with a state that starts so. */
const isClosedFinding = (row) => row.includes('*History.*') || /^(fixed|withdrawn|closed)\b/i.test(splitTableCells(row).at(-1))

/** `### Open findings` holds no closed finding (WORKFLOW §5.3). */
function checkOpenFindings (doc, report) {
  const open = sectionOf(doc, 3, 'Open findings')
  if (open === undefined) return
  const { start, lines } = sectionLines(doc, open)
  lines.forEach((line, i) => {
    if (line.startsWith('|') && isClosedFinding(line)) report.error(doc.path, start + i + 1, 'finding', `a closed finding belongs under ## Closed findings of ${basename(backgroundPathOf(doc))} (WORKFLOW §5.3)`)
  })
}

function checkIds (docs, statements, names, report) {
  const defining = docs.filter(definesEntries)
  const namespaces = new Set([...defining.map(d => namespaceOf(d)).filter(Boolean)])
  const definitions = new Map()
  for (const doc of defining.filter(d => d.of === undefined)) collectDefinitions(doc, namespaces, report, definitions)
  for (const doc of defining.filter(d => d.of !== undefined)) collectDefinitions(doc, namespaces, report, definitions)
  for (const doc of defining) collectMisplaced(doc, namespaces, report, definitions)
  if (namespaces.size > 0) for (const doc of defining.filter(d => d.of === undefined)) checkScenarioHeadings(doc, namespaces, report)
  for (const doc of docs.filter(conforms)) { checkReasons(doc, definitions, report); checkOpenFindings(doc, report) }
  for (const index of docs.filter(d => d.front?.type === 'architecture-index' && conforms(d) && d.background !== undefined)) {
    checkRegister(index.background, docs.filter(d => d.index === index || d === index), definitions, report)
  }
  const codes = [...new Set([...statements.keys()].map(codeOf))]
  const isKnown = (id) => statements.has(id) || isDefined(definitions, id)
  for (const doc of docs.filter(d => d.front?.type !== 'workflow' && d.front?.type !== 'former-ids' && !isUnstructured(d))) {
    if (namespaces.size > 0) checkMentions(doc, idPattern(namespaces), id => isDefined(definitions, id) || (isFrozenRfc(doc) && definitions.has(baseId(id))), 'id', report)
    if (namespaces.size > 0) checkMentions(doc, statementPattern(namespaces), id => statements.has(id), 'statement', report)
    checkWrittenIds(doc, names, isKnown, report)
  }
  const useCases = collectUseCases(definitions, codes)
  checkUseCases(useCases, statements, report)
  return { namespaces, definitions, useCases }
}

/** A sub-item of an entry needs no definition of its own; a scenario does. */
const isDefined = (definitions, id) => definitions.has(id) || (!(isUseCase(id) && isScenario(id)) && definitions.has(baseId(id)))

// ─── Use cases ──────────────────────────────────────────────────────────────

const isUseCase = (id) => /\.J-\d+[a-z]?$/.test(id)
const isScenario = (id) => /[a-z]$/.test(id)

/** The lines that name an entry's statements: its table row, or the paragraph it starts or heads and its diagrams up to the next entry or heading. */
function entryLines (doc, line, starts) {
  if (doc.lines[line].startsWith('|')) return [doc.lines[line]]
  const end = Math.min(doc.headings.find(h => h.line > line)?.line ?? doc.lines.length, ...starts.filter(s => s > line))
  const text = doc.lines[line].startsWith('#') ? doc.raw.findIndex((l, i) => i > line && l.trim() !== '') : line
  const blank = doc.lines.findIndex((l, i) => i >= text && l.trim() === '')
  const paragraph = [doc.lines[line], ...(text < 0 ? [] : doc.lines.slice(text, blank < 0 ? end : Math.min(blank, end)))]
  const diagrams = doc.diagrams.filter(d => d.start > line && d.start < end).flatMap(d => doc.raw.slice(d.start + 1, d.end))
  return [...paragraph, ...diagrams]
}

function namedStatements (lines, codes) {
  if (codes.length === 0) return []
  const regex = new RegExp(`(?<![A-Za-z0-9-])((?:${anyOf(codes)})-\\d+)(?![A-Za-z0-9])`, 'g')
  return [...new Set(lines.flatMap(line => [...line.matchAll(regex)].map(m => m[1])))]
}

/**
 * Use cases and scenarios as `{ id, doc, line, named, statements }`, by ID: `named` are the statements of the
 * entry itself, and `statements` those of a use case together with its scenarios (WORKFLOW §5.4).
 */
function collectUseCases (definitions, codes) {
  const starts = (doc) => [...definitions.values()].filter(d => d.doc === doc).map(d => d.line)
  const entry = (id, d) => {
    const named = namedStatements(entryLines(d.doc, d.line, starts(d.doc)), codes)
    return [id, { id, doc: d.doc, line: d.line, named, statements: named }]
  }
  const useCases = new Map([...definitions].filter(([id]) => isUseCase(id)).map(([id, d]) => entry(id, d)))
  for (const scenario of [...useCases.values()].filter(u => isScenario(u.id))) {
    const useCase = useCases.get(baseId(scenario.id))
    if (useCase !== undefined) useCase.statements = [...new Set([...useCase.statements, ...scenario.statements])]
  }
  return useCases
}

/** The current statements verified at one of `levels` that no scenario names (WORKFLOW §5.4). */
function statementsWithoutScenario (statements, useCases, levels) {
  if (levels === null) return []
  const named = new Set([...useCases.values()].filter(u => isScenario(u.id)).flatMap(u => u.named))
  return [...statements.values()].filter(s => s.state === 'current' && s.levels.some(l => levels.includes(l)) && !named.has(s.id))
}

function checkScenarioCoverage (statements, useCases, levels, report) {
  const missing = statementsWithoutScenario(statements, useCases, levels)
  for (const s of missing) report.error(s.doc.path, s.line + 1, 'use-case', `${s.id} is verified at ${s.levels.filter(l => levels.includes(l)).join(', ')}, and no scenario names it`)
  return missing.map(s => s.id)
}

/** Each use case and scenario names a statement and no removed one, and a scenario's use case is defined. */
function checkUseCases (useCases, statements, report) {
  for (const entry of useCases.values()) {
    const at = [entry.doc.path, entry.line + 1, 'use-case']
    if (isScenario(entry.id) && !useCases.has(baseId(entry.id))) report.error(...at, `${entry.id} is a scenario of ${baseId(entry.id)}, which is not defined`)
    if (entry.statements.length === 0) report.error(...at, `${entry.id} names no statement`)
    for (const id of entry.named.filter(id => statements.get(id)?.state === 'removed')) report.error(...at, `${entry.id} names ${id}, which is removed`)
  }
}

// ─── Review ─────────────────────────────────────────────────────────────────

const collapse = (lines) => lines.join(' ').replace(/\s+/g, ' ').trim()
const isProgressLine = (line) => /^- (Test|State):/.test(line)

/** The item a heading starts: a statement with its heading line, or the prose of a section, keyed by its heading. */
function headingOwner (heading, seen) {
  const statement = heading.level === 4 ? STATEMENT_HEADING.exec(heading.text) : null
  if (statement !== null) return { key: statement[2], kind: 'statement', line: heading.line }
  const count = (seen.get(heading.text) ?? 0) + 1
  seen.set(heading.text, count)
  return { key: count === 1 ? heading.text : `${heading.text} (${count})`, kind: 'section', line: heading.line }
}

/** The item each raw line of `doc` belongs to; `null` for front matter, section headings and the register. */
function lineOwners (doc, definitions) {
  const headings = new Map(doc.headings.map(h => [h.line, h]))
  const register = registerRange(doc)
  const seen = new Map()
  let section = null
  let entry = null
  return doc.raw.map((text, i) => {
    if (headings.has(i) && !definitions.has(i)) { section = headingOwner(headings.get(i), seen); entry = null; return section.kind === 'statement' ? section : null }
    if (definitions.has(i)) entry = { key: definitions.get(i), kind: 'entry', line: i, row: doc.lines[i].startsWith('|') }
    const owner = inRange(register, i) ? null : entry ?? section
    if (entry?.row) entry = null
    return owner
  })
}

const itemText = (item) => collapse(item.lines.filter(line => item.kind !== 'statement' || !isProgressLine(line)))
const isEmptyItem = (item) => item.text === '' || item.text === 'None.'

/**
 * The reviewable items of `doc` by key, in document order: each statement without its `Test:` and `State:`
 * lines, each entry, and the prose of each section outside them (WORKFLOW §5.6).
 */
function documentItems (doc) {
  const items = new Map()
  lineOwners(doc, definitionLines(doc)).forEach((owner, i) => {
    if (owner === null) return
    if (!items.has(owner.key)) items.set(owner.key, { key: owner.key, kind: owner.kind, line: owner.line, lines: [] })
    items.get(owner.key).lines.push(doc.raw[i])
  })
  return new Map([...items].map(([key, item]) => [key, { ...item, text: itemText(item) }]).filter(([, item]) => !isEmptyItem(item)))
}

/** The ID defined on each line of `doc` that defines one. */
const definitionLines = (doc) => new Map(definitionsIn(doc, ownNamespace(doc)).map(d => [d.line, d.id]))

/** The key of the item each raw line of `doc` belongs to, or `null`. */
const lineItems = (doc) => lineOwners(doc, definitionLines(doc)).map(owner => owner?.key ?? null)

/** The items added, changed or removed from `before` to `after`, as `{ key, kind, change, before, after }`. */
function itemChanges (before, after) {
  const kept = [...after.values()].flatMap(item => {
    const old = before.get(item.key)
    if (old === undefined) return [{ key: item.key, kind: item.kind, change: 'added', before: null, after: item }]
    return old.text === item.text ? [] : [{ key: item.key, kind: item.kind, change: 'changed', before: old, after: item }]
  })
  const removed = [...before.values()].filter(item => !after.has(item.key)).map(item => ({ key: item.key, kind: item.kind, change: 'removed', before: item, after: null }))
  return [...kept, ...removed]
}

/** `doc` as it was at `commit`; `null` when it did not exist there. */
function documentAt (doc, commit) {
  try {
    const text = execFileSync('git', ['show', `${commit}:./${basename(doc.path)}`], { cwd: dirname(doc.path), encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 })
    const then = Object.assign(readDocument(doc.path, text), { index: doc.index, of: doc.of, names: { ...doc.names, isFormer: predatesNamespaces(commit, doc.names.docsPath, doc.names.root, doc.names.former) } })
    return withCanonicalIds(then, then.names)
  } catch { return null }
}

/** What changed in `doc` since `commit`, item by item; `null` stands for no commit. */
function changesSince (doc, commit) {
  const before = commit === null ? null : documentAt(doc, commit)
  return itemChanges(before === null ? new Map() : documentItems(before), documentItems(doc))
}

const inBackground = (change) => ({ ...change, key: `${change.key} (background)`, kind: change.kind === 'entry' ? 'reason' : change.kind })

/** What changed since `commit` in `doc` and in its background, which is reviewed with it (WORKFLOW §5.6). */
const reviewedChanges = (doc, commit) => [...changesSince(doc, commit), ...backgroundChanges(doc, commit).map(inBackground)]

/** What changed in the background of `doc`, also when it is gone. */
function backgroundChanges (doc, commit) {
  if (doc.background !== undefined) return changesSince(doc.background, commit)
  const before = commit === null ? null : documentAt({ path: backgroundPathOf(doc), of: doc, names: doc.names }, commit)
  return before === null ? [] : itemChanges(documentItems(before), new Map())
}

/** The document's review as `{ path, reviewed, changed }`: `changed` are the items changed since `reviewed` (WORKFLOW §5.6). */
function checkReviewed (doc, report) {
  const reviewed = doc.front.reviewed === undefined ? null : String(doc.front.reviewed)
  if (reviewed === null) return { path: doc.path, reviewed, changed: [] }
  const place = commitPlace(reviewed, dirname(doc.path))
  if (place !== 'ancestor') {
    report.error(doc.path, 1, 'front-matter', `reviewed ${reviewed} ${place === 'unknown' ? 'is not known to git' : 'is not in the history of HEAD'}`)
    return { path: doc.path, reviewed, changed: [] }
  }
  const changed = reviewedChanges(doc, reviewed).map(c => c.key)
  if (changed.length > 0) report.warning(doc.path, 1, 'reviewed', `${changed.length} item(s) changed since the review at ${reviewed}: ${changed.join(', ')}`)
  return { path: doc.path, reviewed, changed }
}

// ─── References from code ───────────────────────────────────────────────────

const isDirectory = (path) => existsSync(path) && statSync(path).isDirectory()

/** The `sources` of docs/README.md (WORKFLOW §6.4) that exist; reports the rest. */
function sourcesOf (docs, root, report) {
  const index = docs.find(d => d.front?.type === 'docs-index')
  const sources = index?.front?.sources
  if (sources === undefined) return []
  if (!Array.isArray(sources) || sources.some(s => typeof s !== 'string')) {
    report.error(index.path, 1, 'front-matter', 'sources must be a list of directories')
    return []
  }
  for (const source of sources.filter(s => !isDirectory(join(root, s)))) report.error(index.path, 1, 'front-matter', `source directory ${source} does not exist`)
  return sources.filter(s => isDirectory(join(root, s)))
}

/** A changelog says what a release said, so its IDs stay as they were (WORKFLOW §7.2). */
const isChangelog = (file) => basename(file) === 'CHANGELOG.md'

/** Files git tracks under `sources`, outside `docs/` and without changelogs; `null` outside a git repository. */
function trackedFiles (root, sources, docsDir) {
  try {
    const listed = execFileSync('git', ['ls-files', '-z', '--', ...sources], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 })
    const docs = `${relative(root, docsDir)}/`
    return listed.split('\0').filter(file => file !== '' && !file.startsWith(docs) && !isChangelog(file))
  } catch { return null }
}

/** The text of a file, or `null` for a binary one. */
function readText (path) {
  const content = readFileSync(path)
  return content.includes(0) ? null : content.toString('utf-8')
}

function statementProblem (statements, id) {
  if (!statements.has(id)) return 'is not defined'
  return statements.get(id).state === 'removed' ? 'is removed' : null
}

/** Every ID and statement a tracked source file refers to resolves, and no statement is removed. */
function checkSourceReferences (root, docsDir, sources, ids, report) {
  if (sources.length === 0) return
  const files = trackedFiles(root, sources, docsDir)
  if (files === null) return report.error(docsDir, 1, 'reference', `sources are read with git, and ${root} is not a git repository`)
  const isKnown = (id) => ids.statements.has(id) || isDefined(ids.definitions, id)
  const patterns = [
    ids.namespaces.size > 0 && [idPattern(ids.namespaces), id => (isDefined(ids.definitions, id) ? null : 'is not defined')],
    ids.namespaces.size > 0 && [statementPattern(ids.namespaces), id => statementProblem(ids.statements, id)]
  ].filter(Boolean)
  for (const file of files) {
    const path = join(root, file)
    const text = isFile(path) ? readText(path) : null
    if (text === null) continue
    for (const [pattern, problemOf] of patterns) scanReferences(path, text.split('\n'), pattern, problemOf, 'reference', report)
    checkSourceIds(path, text.split('\n'), ids, isKnown, report)
  }
}

/** The statements whose short ID is this one. */
const shortIds = (statements) => {
  const byShort = new Map()
  for (const id of statements.keys()) { const short = id.split('.')[1]; byShort.set(short, [...(byShort.get(short) ?? []), id]) }
  return byShort
}

/** A statement ID as part of an identifier: `test_STORE_SECRET_4_reads` (WORKFLOW §6.2). */
const identifierPattern = (codesBySubject) => {
  const ids = [...codesBySubject].flatMap(([namespace, codes]) => (codes.size === 0 ? [] : [`(?<=${namespace}_)(?:${anyOf(codes)})`]))
  return ids.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9])(${anyOf(codesBySubject.keys())})_(${ids.join('|')})_(\\d+)(?![A-Za-z0-9])`, 'g')
}

/** Code names IDs in full: a former ID is an error, and a word that is the short ID of a statement a warning (WORKFLOW §6.4). */
function checkSourceIds (path, lines, ids, isKnown, report) {
  const former = formerPattern(ids.names.former)
  ids.foreign ??= foreignPattern(ids.names)
  ids.identifier ??= identifierPattern(ids.names.codesBySubject)
  ids.byShort ??= shortIds(ids.statements)
  const short = ids.byShort.size === 0 ? null : (ids.shortPattern ??= token(anyOf(ids.byShort.keys())))
  lines.forEach((line, i) => {
    const now = former === null ? [] : [...line.matchAll(former)].map(match => [match[0], nowOf(match.groups, ids.names.former)]).filter(([, id]) => isKnown(id))
    for (const [was, id] of now) report.error(path, i + 1, 'reference', `${was} is a former ID: write ${id} (WORKFLOW §7.2)`)
    for (const found of unknownNamespaces(line, ids.foreign, ids.names)) report.warning(path, i + 1, 'reference', `${found} looks like an ID, and is in no namespace of the project (WORKFLOW §7.1)`)
    for (const [, namespace, code, number] of ids.identifier === null ? [] : line.matchAll(ids.identifier)) {
      const problem = ids.codes.has(`${namespace}.${code}`) ? statementProblem(ids.statements, `${namespace}.${code}-${number}`) : null
      if (problem !== null) report.error(path, i + 1, 'reference', `${namespace}_${code}_${number} ${problem}`)
    }
    const reported = new Set(now.map(([was]) => was))
    if (short !== null) for (const [found] of [...line.matchAll(short)].filter(([found]) => !reported.has(found))) report.warning(path, i + 1, 'reference', `${found} looks like ${ids.byShort.get(found).join(' or ')} without its namespace (WORKFLOW §7.1)`)
  })
}

/** Each item of `changes` is `<statement> <kind>`, naming a defined statement (WORKFLOW §11.3). */
function checkChanges (doc, statements, report) {
  if (doc.front.changes === undefined) return
  if (!Array.isArray(doc.front.changes)) return report.error(doc.path, 1, 'rfc', 'changes must be a list')
  for (const item of doc.front.changes) {
    const match = CHANGE.exec(String(item))
    if (match === null || !CHANGE_KINDS.includes(match[2])) report.error(doc.path, 1, 'rfc', `change '${item}' is not '<statement> <${CHANGE_KINDS.join('|')}>'`)
    else if (!statements.has(match[1])) report.error(doc.path, 1, 'rfc', `change ${match[1]} names no defined statement`)
  }
}

/** The texts of the statements at `commit`, by their present IDs. */
function statementTextsAt (commit, context) {
  if (context.textsAt.has(commit)) return context.textsAt.get(commit)
  const root = dirname(context.docsDir)
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 })
  const files = git(['ls-tree', '-r', '--name-only', '-z', commit, '--', relative(root, context.docsDir)]).split('\0').filter(file => /\/architecture\/.*\.md$/.test(file))
  const docs = files.map(file => readDocument(join(root, file), git(['show', `${commit}:${file}`])))
  linkDocuments(docs)
  const { former, docsPath } = context.names
  const names = namesOf(docs, former, predatesNamespaces(commit, docsPath, root, former))
  const texts = new Map()
  for (const doc of docs) {
    doc.names = names
    withCanonicalIds(doc, names)
    for (const heading of doc.headings.filter(h => h.level === 4)) {
      const id = STATEMENT_HEADING.exec(heading.text)?.[2]
      if (id !== undefined) texts.set(id, { text: statementText(doc, heading), title: heading.text, state: stateOf(statementFields(doc, heading).state) })
    }
  }
  context.textsAt.set(commit, texts)
  return texts
}

/** Each statement an auditing RFC says it changes differs from what it was when the RFC was written (WORKFLOW §8.2). */
function checkLanded (doc, context, report) {
  if (doc.front.status !== 'auditing' || !Array.isArray(doc.front.changes) || doc.front.changes.length === 0) return
  const commit = doc.front['written-against']
  const required = context.landingFrom !== null && doc.front.number >= context.landingFrom
  if (commit === undefined && !required) return
  if (commit === undefined) return report.error(doc.path, 1, 'rfc', 'an auditing RFC names in written-against the commit whose statements it changes (WORKFLOW §8.2)')
  if (commitPlace(String(commit), dirname(doc.path)) !== 'ancestor') return report.error(doc.path, 1, 'rfc', `written-against ${commit} is not in the history of HEAD`)
  const before = statementTextsAt(String(commit), context)
  for (const item of doc.front.changes.map(String)) {
    const id = CHANGE.exec(item)?.[1]
    const statement = context.statements.get(id)
    if (statement === undefined) continue
    const heading = statement.doc.headings.find(h => h.line === statement.line)
    const was = before.get(id)
    if (statement.state === 'new') report.error(statement.doc.path, statement.line + 1, 'rfc', `${id} still says State: new, and RFC-${String(doc.front.number).padStart(4, '0')} is auditing: its code is committed, so the statement is current (WORKFLOW §8.2)`)
    else if (was?.text === statement.text && was.title === heading.text && was.state === statement.state) report.error(statement.doc.path, statement.line + 1, 'rfc', `RFC-${String(doc.front.number).padStart(4, '0')} says it changes ${id}, and its text is what it was at ${commit}: update the statement, or take it out of changes (WORKFLOW §8.2)`)
  }
}

const isVerification = (id) => /\.S-\d+[a-z]?$/.test(id)

/** Each item of `audit` is a defined Verification entry; an implemented RFC from `audit-from` on has one (WORKFLOW §8.2). */
function checkAudit (doc, definitions, from, report) {
  const audit = doc.front.audit
  if (audit !== undefined && !Array.isArray(audit)) return report.error(doc.path, 1, 'rfc', 'audit must be a list')
  for (const id of (audit ?? []).map(String)) {
    if (!isDefined(definitions, id)) report.error(doc.path, 1, 'rfc', `audit ${id} is not defined`)
    else if (!isVerification(id)) report.error(doc.path, 1, 'rfc', `audit ${id} is not a Verification entry`)
  }
  const required = from !== null && doc.front.status === 'implemented' && doc.front.number >= from
  if (required && (audit ?? []).length === 0) report.error(doc.path, 1, 'rfc', 'an implemented RFC names its falsification audit in audit (WORKFLOW §8.2)')
}

// ─── Readability ────────────────────────────────────────────────────────────

/** Blank out HTML comments (`<!-- ... -->`) outside inline code spans while keeping line count unchanged. */
function withoutHtmlComments (lines) {
  let inComment = false
  return lines.map(line => {
    let out = ''
    let codeTicks = 0
    for (let i = 0; i < line.length;) {
      if (!inComment && line[i] === '`') {
        let run = 1
        while (line[i + run] === '`') run++
        if (codeTicks === 0) codeTicks = run
        else if (codeTicks === run) codeTicks = 0
        out += line.slice(i, i + run)
        i += run
        continue
      }
      if (codeTicks === 0 && !inComment && line.startsWith('<!--', i)) { inComment = true; i += 4 } else if (inComment && line.startsWith('-->', i)) { inComment = false; i += 3 } else { if (!inComment) out += line[i]; i++ }
    }
    return out
  })
}

const stripMarkdownLinkUrls = (text) => text.replace(/\[([^\]]+)\]\((?:<[^<>\n]+>|[^)\s]+)\)/g, '$1')
const stripHtmlEntities = (text) => text.replace(/&(?:#x?[0-9a-f]+|[a-z]+);/gi, '')
const countWords = (text) => stripMarkdownLinkUrls(text).replace(/`+/g, ' ').split(/\s+/).filter(Boolean).length

/** Replaces inline code spans with placeholder words so punctuation inside code never counts as prose punctuation. */
function neutralizeInlineCode (text) {
  return text.replace(/(`+)([\s\S]*?)\1/g, (_, _ticks, inner) => {
    const words = inner.trim().split(/\s+/).filter(Boolean).length
    return words === 0 ? '' : new Array(words).fill('CODE').join(' ')
  })
}

const countProseSemicolons = (text) => (stripHtmlEntities(neutralizeInlineCode(stripMarkdownLinkUrls(text))).match(/;/g) ?? []).length

/** Splits a Markdown table row into trimmed cells, respecting `\|` escapes and matched inline code spans. */
function splitTableCells (line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '')
  const cells = []
  let current = ''
  let codeTicks = 0
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && codeTicks === 0 && trimmed[i + 1] === '|') { current += '|'; i++; continue }
    if (ch === '`') {
      let run = 1
      while (trimmed[i + run] === '`') run++
      const ticks = trimmed.slice(i, i + run)
      if (codeTicks === 0) {
        if (trimmed.indexOf(ticks, i + run) >= 0) codeTicks = run
      } else if (codeTicks === run) {
        codeTicks = 0
      }
      current += ticks
      i += run - 1
      continue
    }
    if (ch === '|' && codeTicks === 0) { cells.push(current.trim()); current = ''; continue }
    current += ch
  }
  cells.push(current.trim())
  return cells
}

const isSeparatorRow = (cells) => cells.length > 0 && cells.every(c => /^:?-{1,}:?$/.test(c))

/** Reports table cells exceeding MAX_CELL_WORDS (WORKFLOW §8.1). */
function checkTableCellWords (doc, lines, startLine, severity, report) {
  const emit = severity === 'error' ? report.error : report.warning
  lines.forEach((line, i) => {
    if (!line.trimStart().startsWith('|')) return
    const cells = splitTableCells(line)
    if (isSeparatorRow(cells)) return
    for (const cell of cells) {
      const words = countWords(cell)
      if (words > MAX_CELL_WORDS) emit(doc.path, startLine + i + 1, 'readability', `table cell has ${words} words (max ${MAX_CELL_WORDS}); move schemas to fenced blocks or shorten prose (WORKFLOW §8.1)`)
    }
  })
}

const isSkippedProseLine = (trimmed) =>
  trimmed === '' || /^#{1,6}\s/.test(trimmed) || trimmed.startsWith('|') ||
  /^- (Test|Level|State):/.test(trimmed) || CRITIQUE_PARAGRAPHS.includes(trimmed) || /^[-*_]{3,}$/.test(trimmed)

/** Groups prose lines into paragraph and bullet units with their starting 0-based line index. */
function proseUnits (lines) {
  const units = []
  let current = null
  const flush = () => { if (current !== null) { units.push(current); current = null } }
  lines.forEach((raw, i) => {
    const trimmed = raw.trim().replace(/^>\s?/, '')
    if (isSkippedProseLine(trimmed)) { flush(); return }
    const bullet = /^(?:[-*+]|\d+\.)\s+(.*)$/.exec(trimmed)
    if (bullet !== null) { flush(); current = { kind: 'bullet', text: bullet[1], line: i }; return }
    if (current === null) current = { kind: 'paragraph', text: trimmed, line: i }
    else current.text += ` ${trimmed}`
  })
  flush()
  return units
}

/** Splits a prose unit into sentences without splitting on inline code or common abbreviations. */
function sentencesOf (text) {
  const clean = stripHtmlEntities(neutralizeInlineCode(stripMarkdownLinkUrls(text)))
  const protectedText = clean.replace(ABBREVIATIONS, (_, abbr) => `${abbr}\u0000`).replace(ETC_MID_SENTENCE, (_, abbr) => `${abbr}\u0000`)
  return protectedText.split(/(?<=[.!?]["')]*)\s+(?=\S)/).map(s => s.replaceAll('\u0000', '.').trim()).filter(Boolean)
}

/** Reports over-dense sentences and bullets (WORKFLOW §8.1). */
function checkProseDensity (doc, lines, startLine, { checkWords, severity }, report) {
  const emit = severity === 'error' ? report.error : report.warning
  for (const unit of proseUnits(lines)) {
    if (checkWords && unit.kind === 'bullet') {
      const words = countWords(unit.text)
      if (words > MAX_BULLET_WORDS) emit(doc.path, startLine + unit.line + 1, 'readability', `bullet has ${words} words (max ${MAX_BULLET_WORDS}); split into shorter bullets or a table (WORKFLOW §8.1)`)
    }
    for (const sentence of sentencesOf(unit.text)) {
      if (checkWords) {
        const words = sentence.split(/\s+/).filter(Boolean).length
        if (words > MAX_SENTENCE_WORDS) emit(doc.path, startLine + unit.line + 1, 'readability', `sentence has ${words} words (max ${MAX_SENTENCE_WORDS}); split or use a decision table (WORKFLOW §8.1)`)
      }
      const semicolons = (sentence.match(/;/g) ?? []).length
      if (semicolons > MAX_SEMICOLONS) emit(doc.path, startLine + unit.line + 1, 'readability', `sentence has ${semicolons} semicolons (max ${MAX_SEMICOLONS}); break into separate sentences, steps, or a table (WORKFLOW §8.1)`)
    }
  }
}

function idOrStatementPattern (ids) {
  const parts = []
  if (ids.namespaces.size > 0) parts.push(idPattern(ids.namespaces), statementPattern(ids.namespaces))
  return parts.length === 0 ? null : `(?:${parts.join('|')})`
}

/** Reports positional cross-references to spec IDs or spec tables (WORKFLOW §8.1). */
function checkPositionalRefs (doc, lines, startLine, ids, severity, report) {
  const emit = severity === 'error' ? report.error : report.warning
  const ref = idOrStatementPattern(ids)
  const ord = '(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\\d+(?:st|nd|rd|th))'
  const num = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten)'
  const patterns = [new RegExp(`\\bthe\\s+table['’]s\\s+${ord}\\s+(?:\\w+\\s+)?(?:rows?|columns?)\\b`, 'gi')]
  if (ref !== null) {
    patterns.push(
      new RegExp(`(?<![A-Za-z0-9-])${ref}['’]s\\s+${ord}\\s+(?:\\w+\\s+)?(?:rows?|columns?|bullets?|items?|paragraphs?|lines?)\\b`, 'gi'),
      new RegExp(`\\b${ord}\\s+(?:\\w+\\s+)?(?:rows?|columns?|bullets?)\\s+(?:of|in)\\s+${ref}(?![A-Za-z0-9])`, 'gi'),
      new RegExp(`\\b(?:rows?|columns?|bullets?)\\s+${num}(?:\\s*(?:[-–—]|to)\\s*${num})?\\s+(?:of|in)\\s+${ref}(?![A-Za-z0-9])`, 'gi')
    )
  }
  lines.forEach((line, i) => {
    const clean = stripMarkdownLinkUrls(line)
    for (const pattern of patterns) {
      for (const [match] of clean.matchAll(pattern)) emit(doc.path, startLine + i + 1, 'readability', `positional spec reference '${match}'; cite the rule by ID and short label instead (WORKFLOW §8.1)`)
    }
  })
}

const RENAME_LEAD = /\b(?:rename|renames|renamed|from|map|maps|mapped|move|moves|moved|migrate|migrates|migrated|change|changes|changed|replace|replaces|replaced|update|updates|updated|convert|converts|converted)\s+$/i

/** Reports bare ID range chains (`NU13 to NU17`, `OF1–OF4`, `SEC-1..SEC-4`, `SEC-1–4`) in Plane 1 (WORKFLOW §8.1). */
function checkIdRanges (doc, lines, startLine, ids, report) {
  const ref = idOrStatementPattern(ids)
  if (ref === null) return
  const range = new RegExp(`(?<![A-Za-z0-9-])(${ref})\\s*(?:[–—]|\\.\\.|\\b(?:to|through)\\b)\\s*(${ref})(?![A-Za-z0-9])`, 'g')
  const hyphenRange = new RegExp(`(?<![A-Za-z0-9-])(${ref})-(${ref})(?![A-Za-z0-9])`, 'g')
  const shortStmt = ids.codes.size > 0 ? new RegExp(`(?<![A-Za-z0-9-])((?:${anyOf(ids.codes)})-\\d+)\\s*(?:[–—]|\\.\\.)\\s*\\d+(?![A-Za-z0-9])`, 'g') : null
  lines.forEach((line, i) => {
    const clean = stripMarkdownLinkUrls(line)
    const reportRange = (match) => report.error(doc.path, startLine + i + 1, 'readability', `bare ID range '${match}' in Plane 1; name each rule with a short label (WORKFLOW §8.1)`)
    for (const m of clean.matchAll(range)) {
      if (/\bto\b/.test(m[0]) && RENAME_LEAD.test(clean.slice(0, m.index))) continue
      reportRange(m[0])
    }
    for (const m of clean.matchAll(hyphenRange)) reportRange(m[0])
    if (shortStmt !== null) for (const m of clean.matchAll(shortStmt)) reportRange(m[0])
  })
}

const stripUrls = (text) => text.replace(/https?:\/\/\S+/gi, '')

/** Plane 1 (`Summary`, `Specification`, `Non-goals`, `Critique`) must stay free of repo paths, code files, positional refs, and ID ranges (WORKFLOW §8.1). */
function checkPlaneOnePurity (doc, cleanLines, context, report) {
  const declaredDirs = context.sources.map(s => s.replace(/^\/+|\/+$/g, '')).filter(s => s !== '' && s !== '.')
  const strictDirs = [...new Set([...DEFAULT_SOURCE_DIRS, ...declaredDirs.filter(d => !AMBIGUOUS_SOURCE_DIRS.includes(d))])].sort((a, b) => b.length - a.length)
  const ambigDirs = [...new Set([...AMBIGUOUS_SOURCE_DIRS, ...declaredDirs.filter(d => AMBIGUOUS_SOURCE_DIRS.includes(d))])].sort((a, b) => b.length - a.length)
  const seg = '[A-Za-z0-9_.@()[\\]-]+'
  const strictPath = new RegExp(`(?:^|[\\s\`('"\\[])(?:\\.\\/)?((?:${strictDirs.map(escapeRegex).join('|')})\\/${seg}(?:\\/${seg})*)`, 'g')
  const ambigPath = new RegExp(`(?:^|[\\s\`('"\\[])(?:\\.\\/)?((?:${ambigDirs.map(escapeRegex).join('|')})\\/(?:${seg}\\/${seg}(?:\\/${seg})*|${seg}\\.[A-Za-z0-9]{1,8}))`, 'g')
  const pathCodeFile = new RegExp(`(?:^|[\\s\`('"\\[])(?:\\.\\/)?((?:${seg}\\/)+${seg}\\.(?:${CODE_FILE_EXT}|c|h))(?![A-Za-z0-9_]|\\.[A-Za-z0-9_])`, 'gi')
  const bareCodeFile = new RegExp(`(?<![A-Za-z0-9_/-])([A-Za-z0-9_[\\]().-]+\\.(?:${CODE_FILE_EXT}))(?![A-Za-z0-9_]|\\.[A-Za-z0-9_])`, 'gi')
  const stripAndReportPath = (text, regex, line, name) => text.replace(regex, (full, rawPath) => {
    const path = rawPath.replace(/\.+$/, '')
    report.error(doc.path, line, 'readability', `Plane 1 (${name}) must not contain repository path '${path}'; move to Plane 2 (WORKFLOW §8.1)`)
    return full.slice(0, full.length - rawPath.length)
  })
  for (const name of PLANE_1_SECTIONS) {
    const heading = sectionOf(doc, 2, name)
    if (heading === undefined) continue
    const { start, end } = sectionLines(doc, heading)
    const slice = cleanLines.slice(start, end)
    slice.forEach((line, i) => {
      const lineNo = start + i + 1
      let text = stripUrls(stripMarkdownLinkUrls(line))
      text = stripAndReportPath(text, strictPath, lineNo, name)
      text = stripAndReportPath(text, ambigPath, lineNo, name)
      text = stripAndReportPath(text, pathCodeFile, lineNo, name)
      for (const [, file] of text.matchAll(bareCodeFile)) {
        if (KNOWN_JS_BRANDS.has(file.toLowerCase())) continue
        report.error(doc.path, lineNo, 'readability', `Plane 1 (${name}) must not name source file '${file}'; move to Plane 2 (WORKFLOW §8.1)`)
      }
    })
    checkPositionalRefs(doc, slice, start, context.ids, 'error', report)
    checkIdRanges(doc, slice, start, context.ids, report)
  }
}

/** Parses Markdown tables inside `lines` (offset `start`), returning `{ line, headers, rows }`. */
function parseTables (lines, start) {
  const tables = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('|')) continue
    if (i + 1 >= lines.length || !lines[i + 1].includes('|') || !isSeparatorRow(splitTableCells(lines[i + 1]))) continue
    const headers = splitTableCells(lines[i])
    const rows = []
    let j = i + 2
    while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) { rows.push({ line: start + j, cells: splitTableCells(lines[j]) }); j++ }
    tables.push({ line: start + i, headers, rows })
    i = j - 1
  }
  return tables
}

function checkTestTable (doc, group, table, definedStatements, report) {
  const names = table.headers.map(h => h.toLowerCase())
  if (names.join('|') !== TEST_COLUMNS.join('|')) {
    report.error(doc.path, table.line + 1, 'readability', `Tests table under '${group.text}' must have columns '| Title | Given | When | Then |' (WORKFLOW §8.1)`)
    return
  }
  if (table.rows.length === 0) report.error(doc.path, table.line + 1, 'readability', `Tests table under '${group.text}' has no test rows (WORKFLOW §8.1)`)
  for (const row of table.rows) {
    if (row.cells.length !== 4 || row.cells.some(c => c === '')) {
      report.error(doc.path, row.line + 1, 'readability', 'each Tests row must fill Title, Given, When, and Then (use — when Given is empty) (WORKFLOW §8.1)')
      continue
    }
    const [title, given, when, then] = row.cells
    if (definedStatements.length > 0 && !definedStatements.some(re => re.test(title))) report.error(doc.path, row.line + 1, 'readability', `test title '${title}' carries no defined statement ID (WORKFLOW §8.1)`)
    for (const [col, value] of [['Title', title], ['Given', given], ['When', when], ['Then', then]]) {
      const semicolons = countProseSemicolons(value)
      if (semicolons > MAX_SEMICOLONS) report.error(doc.path, row.line + 1, 'readability', `Tests '${col}' cell has ${semicolons} semicolons (max ${MAX_SEMICOLONS}); keep one scenario per row (WORKFLOW §8.1)`)
    }
  }
}

/** `## Tests` in a Two-Plane RFC groups tests under `### \`<file>\` (<level>)` with `| Title | Given | When | Then |` tables (WORKFLOW §8.1). */
function checkRfcTests (doc, cleanLines, context, report) {
  const tests = sectionOf(doc, 2, 'Tests')
  if (tests === undefined) return
  const { start, end } = sectionLines(doc, tests)
  const slice = cleanLines.slice(start, end)
  const nonEmpty = slice.map(l => l.trim()).filter(Boolean)
  if (nonEmpty.length === 1 && nonEmpty[0] === 'None.') return
  const groups = childrenOf(doc, tests, 3)
  if (groups.length === 0) return report.error(doc.path, tests.line + 1, 'readability', "Tests must group cases under '### `<file>` (<level>)' subheadings with a '| Title | Given | When | Then |' table, or say 'None.' (WORKFLOW §8.1)")
  slice.forEach((line, i) => {
    if (/^\s*[-*+]\s+/.test(line) && !(line.includes('|') && isSeparatorRow(splitTableCells(line)))) {
      report.error(doc.path, start + i + 1, 'readability', "Tests must use '| Title | Given | When | Then |' tables, not bullet lists (WORKFLOW §8.1)")
    }
  })
  const definedStatements = [...context.statements.values()].filter(s => s.state !== 'removed').map(s => idToken(s.id))
  for (const group of groups) {
    const match = TEST_GROUP_HEADING.exec(group.text)
    if (match === null) report.error(doc.path, group.line + 1, 'readability', `test group heading '${group.text}' must be '\`<file>\` (<level>)' (WORKFLOW §8.1)`)
    else if (context.levels !== null && !context.levels.includes(match[2])) report.error(doc.path, group.line + 1, 'readability', `test group level '${match[2]}' is not declared in docs/README.md levels`)
    const range = sectionLines(doc, group)
    const tables = parseTables(cleanLines.slice(range.start, range.end), range.start)
    if (tables.length === 0) report.error(doc.path, group.line + 1, 'readability', `test group '${group.text}' has no '| Title | Given | When | Then |' table (WORKFLOW §8.1)`)
    for (const table of tables) checkTestTable(doc, group, table, definedStatements, report)
  }
}

function checkRfcReadability (doc, context, report) {
  const cleanLines = withoutHtmlComments(doc.lines)
  checkPlaneOnePurity(doc, cleanLines, context, report)
  checkTableCellWords(doc, cleanLines, 0, 'error', report)
  checkProseDensity(doc, cleanLines, 0, { checkWords: true, severity: 'error' }, report)
  checkRfcTests(doc, cleanLines, context, report)
}

function checkArchitectureReadability (doc, ids, report) {
  const cleanLines = withoutHtmlComments(doc.lines)
  const spec = sectionOf(doc, 2, 'Specification')
  if (spec !== undefined) {
    const { start, end } = sectionLines(doc, spec)
    const slice = cleanLines.slice(start, end)
    checkTableCellWords(doc, slice, start, 'warning', report)
    checkProseDensity(doc, slice, start, { checkWords: false, severity: 'warning' }, report)
  }
  checkPositionalRefs(doc, cleanLines, 0, ids, 'warning', report)
}

function checkRfc (doc, context, report) {
  const twoPlane = isTwoPlaneRfc(doc, context.twoPlaneFrom)
  if (doc.front.sections !== 'legacy') { checkRfcSections(doc, twoPlane, report); checkRfcCritique(doc, report) }
  if (twoPlane) checkRfcReadability(doc, context, report)
  checkChanges(doc, context.statements, report)
  checkLanded(doc, context, report)
  checkAudit(doc, context.definitions, context.auditFrom, report)
  checkCommits(doc, report)
}

/** Statement codes declared by conforming documents, and by those not restructured yet. */
function declaredCodes (docs) {
  const codesIn = (list) => new Set(list.flatMap(fullCodes))
  return { conforming: codesIn(docs.filter(conforms)), other: codesIn(docs.filter(d => isArchitecture(d) && !conforms(d))) }
}

/** The documents of `docsDir` linked to each other, with every ID in full. */
function readDocuments (docsDir, formerNames) {
  const docs = listMarkdown(docsDir).map(path => readDocument(path))
  linkDocuments(docs)
  const own = formerIds(docs)
  const isFormer = formerNames !== undefined && own.codes.size + own.prefixes.size === 0 && formerNames.codes.size + formerNames.prefixes.size > 0
  const root = dirname(docsDir)
  const names = { ...namesOf(docs, formerNames ?? own, isFormer), root, docsPath: relative(root, docsDir) }
  for (const doc of docs) { doc.names = names; withCanonicalIds(doc, names) }
  return { docs, names }
}

/**
 * Checks `docsDir`, whose parent is the repository root; returns the report, statements and codes.
 * `formerNames` reads the documents of an older commit, whose IDs may be the former ones of the present documents.
 */
function analyze (docsDirArg, { former } = {}) {
  const docsDir = resolve(docsDirArg)
  const report = createReport()
  const { docs, names } = readDocuments(docsDir, former)
  for (const doc of docs) checkFrontMatter(doc, report)
  for (const doc of docs.filter(d => d.front?.type === 'former-ids')) for (const { line, message } of formerProblems(doc)) report.error(doc.path, line + 1, 'id', message)
  checkUniqueDeclarations(docs, report)
  checkWorkflowVersion(docs, report)
  const root = dirname(docsDir)
  const levels = declaredLevels(docs, report)
  const statements = checkArchitecture(docs, { root, levels }, report)
  const { namespaces, definitions, useCases } = checkIds(docs, statements, names, report)
  const declaredScenarioLevels = scenarioLevels(docs, levels, report)
  const withoutScenario = checkScenarioCoverage(statements, useCases, declaredScenarioLevels, report)
  for (const index of docs.filter(d => d.front?.type === 'docs-index')) { checkSystemDiagram(index, report); checkViews(index, report); checkGlossary(index, report) }
  const codes = declaredCodes(docs)
  const sources = sourcesOf(docs, root, report)
  const ids = { namespaces, definitions, statements, names, codes: codes.conforming }
  checkSourceReferences(root, docsDir, sources, ids, report)
  const rfcContext = { statements, definitions, auditFrom: auditFrom(docs, report), twoPlaneFrom: twoPlaneFrom(docs, report), landingFrom: landingFrom(docs, report), sources, ids, levels, docsDir, docs, names, textsAt: new Map() }
  for (const doc of docs.filter(d => d.front?.type === 'rfc')) checkRfc(doc, rfcContext, report)
  for (const doc of docs.filter(conforms)) checkArchitectureReadability(doc, ids, report)
  checkRfcIndex(docs, report)
  checkRfcNumbers(docs, report)
  for (const doc of docs.filter(hasCheckedDiagrams)) for (const diagram of doc.diagrams) checkDiagram(doc, diagram, report)
  const cache = new Map()
  for (const doc of docs.filter(d => d.front?.type !== 'workflow')) checkLinks(doc, cache, report)
  checkMaps(docs, useCases, statements, report)
  checkMapFile(docs, docsDir, { statements, useCases, levels: levels ?? [] }, report)
  const reviews = docs.filter(conforms).map(doc => checkReviewed(doc, report))
  return { report, docs, names, definitions, statements, codes, useCases, withoutScenario, reviews, levels: levels ?? [], scenarioLevels: declaredScenarioLevels ?? [] }
}

const check = (docsDir) => analyze(docsDir).report

function main () {
  const docsDir = resolve(process.argv[2] ?? 'docs')
  if (!existsSync(docsDir)) { console.error(`${docsDir} does not exist`); process.exit(2) }
  const errors = printReport(check(docsDir), process.cwd())
  process.exit(errors > 0 ? 1 : 0)
}

export {
  analyze, codesOf, formerIds, formerPattern, formerProblems, hasCheckedDiagrams, isChangelog, isClosedFinding, isFrozenRfc, linesOf, nowOf, outsideNames, readDocument, withoutFormerIds, check, createReport, definesEntries, printReport, renderMap, sectionLines, slug, parseFrontMatter, CHANGE, MAP_FILE, VIEWS,
  clicksOf, diagramsIn, documentAt, idToken, reachedFrom, codeOf, fencedBlocks, isScenario, lineItems, mapDiagramsIn, namespaceOf, reviewedChanges, sectionOf
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
