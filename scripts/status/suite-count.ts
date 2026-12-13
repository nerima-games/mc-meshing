import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

type AssertionResult = { readonly status: string }
type TestFile = { readonly name: string; readonly assertionResults: ReadonlyArray<AssertionResult> }
type VitestReport = { readonly testResults: ReadonlyArray<TestFile> }
type CountCheck = {
  readonly id: string
  readonly title: string
  readonly group: 'ci'
  readonly owner: 'mc-meshing'
  readonly verdict: 'pass'
  readonly value: number
  readonly unit: 'tests' | 'files'
  readonly evidence: ReadonlyArray<never>
  readonly testRef: { readonly file: 'test' }
  readonly measuredAt: string
}

export const checksFromReport = (report: VitestReport, measuredAt: string): ReadonlyArray<CountCheck> => {
  const unitFiles = report.testResults.filter((file) => {
    const name = file.name.replaceAll('\\', '/')
    return !name.split('/').some((segment, index, segments) => segment === 'test' && segments[index + 1] === 'e2e')
  })
  const countsAvailable = unitFiles.length > 0 && unitFiles.every((file) => file.assertionResults.length > 0)
  const passed = unitFiles.flatMap((file) => file.assertionResults).filter((test) => test.status === 'passed').length
  if (!countsAvailable || passed === 0) return []

  const base = {
    group: 'ci',
    owner: 'mc-meshing',
    verdict: 'pass',
    evidence: [],
    testRef: { file: 'test' },
    measuredAt,
  } as const
  return [
    { ...base, id: 'ci/count/tests/mc-meshing', title: 'Unit tests passed', value: passed, unit: 'tests' },
    { ...base, id: 'ci/count/files/mc-meshing', title: 'Unit test files', value: unitFiles.length, unit: 'files' },
  ]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [reportPath] = process.argv.slice(2)
  if (reportPath === undefined) throw new Error('Usage: suite-count.ts <vitest-report.json>')
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as VitestReport
  const checks = checksFromReport(report, new Date().toISOString())
  process.stdout.write(`status_checks=${JSON.stringify(checks)}\n`)
}
