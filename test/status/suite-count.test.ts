import { describe, expect, it } from 'vitest'
import { checksFromReport } from '../../scripts/status/suite-count'

const measuredAt = '2026-12-13T00:00:00.000Z'

describe('checksFromReport', () => {
  it('counts passing unit tests and files while excluding E2E results', () => {
    const checks = checksFromReport({
      testResults: [
        { name: '/repo/test/first.test.ts', assertionResults: [{ status: 'passed' }, { status: 'failed' }] },
        { name: 'C:\\repo\\test\\second.test.ts', assertionResults: [{ status: 'passed' }] },
        { name: '/repo/test/e2e/smoke.test.ts', assertionResults: [{ status: 'passed' }] },
      ],
    }, measuredAt)

    expect(checks).toMatchObject([
      { id: 'ci/count/tests/mc-meshing', group: 'ci', owner: 'mc-meshing', verdict: 'pass', value: 2, unit: 'tests' },
      { id: 'ci/count/files/mc-meshing', group: 'ci', owner: 'mc-meshing', verdict: 'pass', value: 2, unit: 'files' },
    ])
  })

  it('returns no checks when there are no unit files, an empty unit file, or no passing tests', () => {
    expect(checksFromReport({ testResults: [] }, measuredAt)).toEqual([])
    expect(checksFromReport({
      testResults: [{ name: '/repo/test/empty.test.ts', assertionResults: [] }],
    }, measuredAt)).toEqual([])
    expect(checksFromReport({
      testResults: [{ name: '/repo/test/failing.test.ts', assertionResults: [{ status: 'failed' }] }],
    }, measuredAt)).toEqual([])
  })

  it('returns no checks when the report contains only E2E files', () => {
    expect(checksFromReport({
      testResults: [{ name: '/repo/test/e2e/smoke.test.ts', assertionResults: [{ status: 'passed' }] }],
    }, measuredAt)).toEqual([])
  })
})
