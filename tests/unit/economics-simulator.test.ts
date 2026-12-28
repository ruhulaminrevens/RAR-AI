import { describe, expect, it } from 'vitest';
import {
  ECONOMICS_SAFETY_BOUNDARY,
  simulateUnitEconomics,
  SYNTHETIC_ECONOMICS_DEMO,
  validateEconomicsSimulateRequest,
} from '../../shared/business/economicsSimulator';

describe('Business OS Economics Simulator pure L0 engine (T172)', () => {
  it('computes exact integer-paisa COGS, BOM wastage, contribution margin, break-even, and 3 scenarios', () => {
    const res = simulateUnitEconomics(SYNTHETIC_ECONOMICS_DEMO);
    expect(Object.isFrozen(ECONOMICS_SAFETY_BOUNDARY)).toBe(true);
    expect(res.simulation_only).toBe(true);
    expect(res.posting_locked).toBe(true);
    expect(res.authorization).toBe(false);
    expect(res.execution).toBe('NOT_RUN');
    expect(res.zero_ai_calls).toBe(true);

    // Material 14000 * 450 / 10000 = 630 paisa wastage
    // Unit COGS = 14000 + 630 + 4500 + 2500 = 21630 paisa
    // Variable = 21630 + 6000 = 27630 paisa
    // Contribution = 45000 - 27630 = 17370 paisa
    // Break-even = ceil(18000000 / 17370) = 1037 units
    expect(res.base.wastage_cost_paisa).toBe(630);
    expect(res.base.unit_cogs_paisa).toBe(21_630);
    expect(res.base.contribution_margin_paisa).toBe(17_370);
    expect(res.base.break_even_status).toBe('REACHABLE');
    expect(res.base.break_even_units).toBe(1_037);
    expect(res.base.monthly_net_profit_paisa).toBe(1_800 * 17_370 - 18_000_000);
    expect(res.base.annual_net_profit_paisa).toBe(res.base.monthly_net_profit_paisa * 12);

    expect(res.scenarios.map((s) => s.id)).toEqual(['base', 'conservative', 'growth']);
    expect(res.scenarios[1]?.monthly_units).toBe(1_440);
    expect(res.scenarios[1]?.wastage_bps).toBe(650);
    expect(res.scenarios[2]?.monthly_units).toBe(2_250);
  });

  it('guards UNREACHABLE break-even when unit variable cost meets or exceeds selling price', () => {
    const res = simulateUnitEconomics({
      ...SYNTHETIC_ECONOMICS_DEMO,
      selling_price_paisa: 20_000,
    });
    expect(res.base.contribution_margin_paisa).toBeLessThanOrEqual(0);
    expect(res.base.break_even_status).toBe('UNREACHABLE');
    expect(res.base.break_even_units).toBeNull();
    expect(res.base.break_even_revenue_paisa).toBeNull();
    expect(res.scenario_csv).toContain('UNREACHABLE');
  });

  it('produces formula-safe CSV neutralizing leading formula characters in product name', () => {
    const res = simulateUnitEconomics({
      ...SYNTHETIC_ECONOMICS_DEMO,
      product_name: '=SUM(A1:A5)',
    });
    expect(res.scenario_csv).toContain("'=SUM(A1:A5)");
  });

  it('validates strict input bounds and rejects unknown keys or non-integer amounts', () => {
    expect(validateEconomicsSimulateRequest({ ...SYNTHETIC_ECONOMICS_DEMO, extra: true })).toBeNull();
    expect(
      validateEconomicsSimulateRequest({ ...SYNTHETIC_ECONOMICS_DEMO, selling_price_paisa: 0 }),
    ).toBeNull();
    expect(
      validateEconomicsSimulateRequest({ ...SYNTHETIC_ECONOMICS_DEMO, selling_price_paisa: 12.5 }),
    ).toBeNull();
    expect(validateEconomicsSimulateRequest(SYNTHETIC_ECONOMICS_DEMO)).not.toBeNull();
  });
});
