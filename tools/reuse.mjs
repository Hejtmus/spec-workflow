#!/usr/bin/env node
/**
 * Spec Workflow reuse check (WORKFLOW.md §11.1). No dependencies: Node ≥ 20.
 *
 *   node docs/tools/reuse.mjs <commit> <tree>
 *
 * Says whether the reports of a run that tested `tree`, at `commit`, hold for HEAD: `same-tree` when
 * HEAD has that tree, `version-change` when HEAD differs from that commit only by a version change.
 * Prints the basis and exits 0, or prints why not and exits 1.
 */
import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'

const USAGE = 'usage: reuse.mjs <commit> <tree>'
const CHANGESET = /^\.changeset\/(?!README\.md$)[^/]+\.md$/

function git (root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 })
}

function gitOrNull (root, args) {
  try { return git(root, args) } catch { return null }
}

const treeOf = (root, commit) => gitOrNull(root, ['rev-parse', '--verify', '--quiet', `${commit}^{tree}`])?.trim() ?? null
const fileAt = (root, commit, file) => gitOrNull(root, ['show', `${commit}:${file}`])

function changedFiles (root, from) {
  const fields = git(root, ['diff', '--name-status', '-z', '--no-renames', from, 'HEAD']).split('\0').filter(field => field !== '')
  const changes = []
  for (let i = 0; i < fields.length; i += 2) changes.push({ status: fields[i], file: fields[i + 1] })
  return changes
}

function withoutNodeVersion (text) {
  const { version, ...rest } = JSON.parse(text)
  return JSON.stringify(rest)
}

function withoutCargoVersion (text) {
  return text.split(/^(?=\[)/m).map(section => section.startsWith('[package]') ? section.replace(/^version\s*=.*$/m, '') : section).join('')
}

const WITHOUT_VERSION = { 'package.json': withoutNodeVersion, 'Cargo.toml': withoutCargoVersion, VERSION: () => '' }

function onlyVersionChanged (root, from, file) {
  const strip = WITHOUT_VERSION[posix.basename(file)]
  const before = fileAt(root, from, file)
  const after = fileAt(root, 'HEAD', file)
  if (before === null || after === null) return false
  try { return strip(before) === strip(after) } catch { return false }
}

/** Whether `change` is part of a version change (WORKFLOW §11.1): a manifest's version, a changelog, a consumed changeset. */
function isVersionChange (root, from, { status, file }) {
  if (status === 'D') return CHANGESET.test(file)
  if (posix.basename(file) === 'CHANGELOG.md') return status === 'A' || status === 'M'
  if (posix.basename(file) in WITHOUT_VERSION) return status === 'M' && onlyVersionChanged(root, from, file)
  return false
}

/**
 * Whether the reports of a run that tested `tree` at `commit` hold for HEAD of `root`:
 * `{ basis: 'same-tree' | 'version-change' }`, or `{ basis: null, reason }`.
 */
function reuseBasis (root, { commit, tree }) {
  if (treeOf(root, 'HEAD') === tree) return { basis: 'same-tree' }
  const committed = treeOf(root, commit)
  if (committed === null) return { basis: null, reason: `${commit} is not in this repository, and HEAD's tree is not ${tree}` }
  if (committed !== tree) return { basis: null, reason: `${commit} has tree ${committed}, not ${tree}` }
  const other = changedFiles(root, commit).find(change => !isVersionChange(root, commit, change))
  if (other !== undefined) return { basis: null, reason: `${other.file} changed beyond a version change since ${commit}` }
  return { basis: 'version-change' }
}

function main () {
  const [commit, tree, ...rest] = process.argv.slice(2)
  if (commit === undefined || tree === undefined || rest.length > 0) { console.error(USAGE); process.exit(2) }
  const { basis, reason } = reuseBasis(process.cwd(), { commit, tree })
  if (basis === null) { console.log(`not reusable: ${reason}`); process.exit(1) }
  console.log(basis)
}

export { reuseBasis }

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
