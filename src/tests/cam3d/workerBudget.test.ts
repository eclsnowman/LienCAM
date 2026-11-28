import { describe, expect, it } from 'vitest';
import { workerBudget } from '../../cam3d/worker/workerBudget';

describe('worker budget: the one place pools are sized (sized for speed, DRO survives full load)', () => {
  it('planner pool: all four on a 4-core host, two spare above, at most eight', () => {
    expect(workerBudget('planner', 2)).toBe(0);
    expect(workerBudget('planner', 4)).toBe(4);
    expect(workerBudget('planner', 8)).toBe(6);
    expect(workerBudget('planner', 16)).toBe(8);
  });
  it('drop-contact rows: four on hosts with four or more cores, none below', () => {
    expect(workerBudget('rows', 2)).toBe(0);
    expect(workerBudget('rows', 3)).toBe(0);
    expect(workerBudget('rows', 4)).toBe(4);
    expect(workerBudget('rows', 8)).toBe(4);
    expect(workerBudget('rows', 16)).toBe(4);
  });
  it('an unknown core count runs in line', () => {
    expect(workerBudget('planner', Number.NaN)).toBe(0);
    expect(workerBudget('rows', Number.NaN)).toBe(0);
  });
});
