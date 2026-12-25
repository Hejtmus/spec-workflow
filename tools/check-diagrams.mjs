#!/usr/bin/env node
/**
 * Spec Workflow diagram checker (WORKFLOW.md §5.4): parses every Mermaid diagram of the documents with Mermaid itself.
 * Needs the project's development dependency `mermaid`, 13 or later, which parses without a browser.
 *
 *   node docs/tools/check-diagrams.mjs [docsDir]
 *
 * Prints `path:line: diagram: message` for every diagram that does not parse, and exits 1 when there is one.
 * Exits 2 when Mermaid is not installed.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { analyze, createReport, hasCheckedDiagrams, printReport } from './check-docs.mjs'

const NOT_INSTALLED = 'mermaid is not installed: add it as a development dependency, for example `pnpm add -D mermaid`'

async function loadParser () {
  const { default: mermaid } = await import('mermaid')
  return async (source) => await mermaid.parse(source)
}

const onOneLine = (message) => message.split('\n').map(line => line.trim()).filter(Boolean).join(' ')

const sourceOf = (doc, diagram) => doc.writtenRaw.slice(diagram.start + 1, diagram.end).join('\n')

async function checkDiagram (doc, diagram, parse, report) {
  try {
    await parse(sourceOf(doc, diagram))
  } catch (error) {
    report.error(doc.path, diagram.start + 1, 'diagram', `Mermaid cannot parse this diagram: ${onOneLine(String(error.message))}`)
  }
}

/** Parses each diagram under `docsDir`; returns a report with an error for each that fails. */
async function checkDiagrams (docsDir, parse) {
  const parser = parse ?? await loadParser()
  const report = createReport()
  for (const doc of analyze(docsDir).docs.filter(hasCheckedDiagrams)) for (const diagram of doc.diagrams) await checkDiagram(doc, diagram, parser, report)
  return report
}

const isMissing = (error) => error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes("'mermaid'")

async function main () {
  const docsDir = resolve(process.argv[2] ?? 'docs')
  if (!existsSync(docsDir)) { console.error(`${docsDir} does not exist`); process.exit(2) }
  const parse = await loadParser().catch(error => {
    if (!isMissing(error)) throw error
    console.error(NOT_INSTALLED)
    process.exit(2)
  })
  process.exit(printReport(await checkDiagrams(docsDir, parse), process.cwd()) > 0 ? 1 : 0)
}

export { checkDiagrams }

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
