// @vitest-environment jsdom
//
// Tooltip sweep (11-02): every control in the New UI gets a brief hover tip. The root tip served
// buttons, [role=button] and tabs but no select, so Simulate's Resolution / Speed, Control's
// probe selects and the machine bar's Kind / Controller showed nothing on hover. A select now
// shows its own name (aria-label, else its <label>, else its title), never its options' words.
import { afterEach, describe, expect, it } from 'vitest'
import { rootTipTarget } from '../../components/kit/surfaces/tooltipTargets'

afterEach(() => { document.body.innerHTML = '' })

const html = (s: string) => { document.body.innerHTML = s }
const option = (id: string) => document.getElementById(id)!.querySelector('option')!

describe('the root tooltip serves selects', () => {
  it('a select tips its aria-label', () => {
    html('<select id="s" aria-label="Resolution"><option>Fine</option><option>Coarse</option></select>')
    expect(rootTipTarget(document.getElementById('s'))?.name).toBe('Resolution')
  })

  it('a select tips the words it is labelled by (a probing row)', () => {
    html('<div><span id="l">Sensed by</span><select id="s" aria-labelledby="l"><option>Probe</option></select></div>')
    expect(rootTipTarget(document.getElementById('s'))?.name).toBe('Sensed by')
  })

  it('a select tips its <label> (by for= or by wrapping)', () => {
    html('<label for="a">Kind</label><select id="a"><option>Router</option></select>'
      + '<label>Baud <select id="b"><option>115200</option></select></label>')
    expect(rootTipTarget(document.getElementById('a'))?.name).toBe('Kind')
    expect(rootTipTarget(document.getElementById('b'))?.name).toMatch(/^Baud/)
    expect(rootTipTarget(document.getElementById('b'))?.name).not.toContain('115200')
  })

  it('hovering an option tips its select, by name', () => {
    html('<select id="s" title="Speed"><option>1x</option></select>')
    const hit = rootTipTarget(option('s'))
    expect(hit?.el.id).toBe('s')
    expect(hit?.name).toBe('Speed')
  })

  it('a select with no name shows no tip (never its options\' words)', () => {
    html('<select id="s"><option>G54</option><option>G55</option></select>')
    expect(rootTipTarget(document.getElementById('s'))).toBeNull()
  })
})
