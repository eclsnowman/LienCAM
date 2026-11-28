// Machine seat 11-13 (sim run sheet S4): Report() keeps every line for replay
// at every hello, so "[bridge] program STOPPED by E-STOP: the run did NOT
// complete" was said a second time at the next Connect - a stale event read as
// a second stop. A run-ending line is said once: live when a session hears it,
// else at the next hello only. Proven on the SimUC100 kit before/after; this
// pins the source so the replay cannot come back.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const machine = readFileSync(resolve(__dirname, '../../../pendant/uccnc-bridge/Machine.cs'), 'utf8')
const bridge = readFileSync(resolve(__dirname, '../../../pendant/uccnc-bridge/Bridge.cs'), 'utf8')

describe('a run-ending bridge line is said once', () => {
  it('both "program STOPPED by" lines go through ReportOnce, none through Report', () => {
    const stopped = [...machine.matchAll(/(\w+)\("\[bridge\] program STOPPED by/g)].map((m) => m[1])
    expect(stopped.length).toBe(2)
    expect(stopped.every((call) => call === 'ReportOnce')).toBe(true)
  })

  it('ReportOnce keeps a line only when no live session took it, and marks it Once', () => {
    const body = machine.slice(machine.indexOf('void ReportOnce('), machine.indexOf('public ReportLine[] OpenReport()'))
    expect(body).toMatch(/try \{ live\(text, severity\); return; \}/)
    expect(body).toMatch(/openReport\.Add\(new ReportLine\(text, severity, true\)\)/)
  })

  it('the hello snapshot drops Once lines, so a second Connect does not say them again', () => {
    const open = machine.slice(machine.indexOf('public ReportLine[] OpenReport()'))
    expect(open.slice(0, 400)).toMatch(/openReport\.RemoveAll\(line => line\.Once\)/)
    // The only reader of the report is the hello replay.
    expect(bridge.match(/machine\.OpenReport\(\)/g)?.length).toBe(1)
  })
})
