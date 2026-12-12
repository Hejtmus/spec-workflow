import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { reuseBasis } from './reuse.mjs'
import { project, removeProjects } from './fixtures.mjs'

afterEach(removeProjects)

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const NODE_MANIFEST = '{\n  "name": "secrets",\n  "version": "1.0.0",\n  "dependencies": { "store": "workspace:*" }\n}\n'
const CARGO_MANIFEST = '[package]\nname = "store"\nversion = "0.3.0"\n\n[dependencies]\nserde = { version = "1.0" }\n'

function write (root, files) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) { rmSync(join(root, path)); continue }
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
}

function commit (root, files = {}) {
  write(root, files)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'next')
  return { commit: git(root, 'rev-parse', 'HEAD'), tree: git(root, 'rev-parse', 'HEAD^{tree}') }
}

/** A repository whose first commit is the tested one. */
function tested () {
  const root = project({ 'package.json': NODE_MANIFEST, 'crates/store/Cargo.toml': CARGO_MANIFEST, 'crates/store/VERSION': '0.3.0\n', '.changeset/brave-owls.md': '---\n"secrets": minor\n---\n\nReads are cached.\n', '.changeset/README.md': 'Changesets.\n' })
  git(root, 'init', '-q')
  return { root, run: commit(root) }
}

describe('reuse', () => {
  test('a run of the same tree holds, even when its commit is not in the repository, as a merge commit keeps the tested tree', () => {
    const { root, run } = tested()
    git(root, 'commit', '-q', '--amend', '-m', 'merged')
    assert.deepEqual(reuseBasis(root, { commit: '0'.repeat(40), tree: run.tree }), { basis: 'same-tree' })
  })

  test('a version change holds: manifest versions, changelogs and consumed changesets', () => {
    const { root, run } = tested()
    commit(root, {
      'package.json': NODE_MANIFEST.replace('1.0.0', '1.1.0'),
      'crates/store/Cargo.toml': CARGO_MANIFEST.replace('version = "0.3.0"', 'version = "0.4.0"'),
      'crates/store/VERSION': '0.4.0\n',
      'CHANGELOG.md': '# secrets\n\n## 1.1.0\n\nReads are cached.\n',
      '.changeset/brave-owls.md': null
    })
    assert.deepEqual(reuseBasis(root, run), { basis: 'version-change' })
  })

  test('a change beyond the version does not hold, and says which file', () => {
    const cases = {
      'a manifest field other than the version': { 'package.json': NODE_MANIFEST.replace('workspace:*', 'workspace:^') },
      'a dependency version in a Cargo manifest': { 'crates/store/Cargo.toml': CARGO_MANIFEST.replace('"1.0"', '"1.1"') },
      'a source file': { 'src/secrets.test.ts': 'changed\n' },
      'the changesets README': { '.changeset/README.md': null },
      'a changeset added': { '.changeset/quiet-lake.md': '---\n"secrets": patch\n---\n\nFix.\n' }
    }
    for (const [name, files] of Object.entries(cases)) {
      const { root, run } = tested()
      commit(root, files)
      const result = reuseBasis(root, run)
      assert.equal(result.basis, null, name)
      assert.match(result.reason, new RegExp(Object.keys(files)[0].replaceAll('.', '\\.')), name)
    }
  })

  test('a commit absent from the repository with another tree, or a commit whose tree is not the tested one, does not hold', () => {
    const { root, run } = tested()
    const next = commit(root, { 'package.json': NODE_MANIFEST.replace('1.0.0', '1.0.1') })
    commit(root, { 'package.json': NODE_MANIFEST.replace('1.0.0', '1.0.2') })
    assert.match(reuseBasis(root, { commit: '0'.repeat(40), tree: run.tree }).reason, /is not in this repository/)
    assert.match(reuseBasis(root, { commit: run.commit, tree: next.tree }).reason, new RegExp(`has tree ${run.tree}`))
  })
})
