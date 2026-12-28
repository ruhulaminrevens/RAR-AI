/**
 * Pure L0 Business OS Economics Simulator (T172; R41, R49, ADR16).
 *
 * Hard invariants:
 * - Runtime-agnostic pure TypeScript (zero Node/DOM/Cloudflare imports).
 * - Exact integer-paisa (1 BDT = 100 paisa) and basis-point (10,000 bps = 100%) arithmetic via BigInt.
 * - Couples BOM wastage bps directly into unit COGS and contribution margin.
 * - Explicit UNREACHABLE break-even guard whenever contribution margin <= 0.
 * - Three deterministic sensitivity scenarios: base, conservative, growth.
 * - Formula-safe RFC-4180 CSV export reusing shared/office/tallyBridge.ts.
 * - Strictly simulation-only, posting locked, zero D1 writes, zero AI calls.
 */
import { formatPaisa, MAX_ABS_PAISA, toFormulaSafeCsv } from '../office/tallyBridge';

export const ECONOMICS_SCHEMA = 1 as const;
export const ECONOMICS_POLICY = 'rar-business-economics-v1' as const;
export const ECONOMICS_BODY_MAX_BYTES = 32 * 1024;
export const MAX_MONTHLY_UNITS = 10_000_000;

export const ECONOMICS_SAFETY_BOUNDARY = Object.freeze({
  simulation_only: true,
  posting_locked: true,
  read_only: true,
  authorization: false,
  execution: 'NOT_RUN',
  zero_ai_calls: true,
  p3_egress_blocked: true,
  owner_only: true,
} as const);

export type EconomicsSafetyBoundary = typeof ECONOMICS_SAFETY_BOUNDARY;

export interface EconomicsSimulateInput {
  product_name: string;
  selling_price_paisa: number;
  material_cost_paisa: number;
  bom_wastage_bps: number;
  packaging_cost_paisa: number;
  direct_labor_paisa: number;
  delivery_marketing_paisa: number;
  monthly_fixed_cost_paisa: number;
  expected_monthly_units: number;
  conservative_volume_bps?: number;
  conservative_wastage_delta_bps?: number;
  growth_volume_bps?: number;
  growth_price_delta_bps?: number;
}

export type ScenarioId = 'base' | 'conservative' | 'growth';
export type BreakEvenStatus = 'REACHABLE' | 'UNREACHABLE';

export interface EconomicsScenarioResult {
  id: ScenarioId;
  monthly_units: number;
  selling_price_paisa: number;
  wastage_bps: number;
  wastage_cost_paisa: number;
  unit_cogs_paisa: number;
  unit_variable_cost_paisa: number;
  contribution_margin_paisa: number;
  gross_margin_bps: number;
  contribution_margin_bps: number;
  break_even_status: BreakEvenStatus;
  break_even_units: number | null;
  break_even_revenue_paisa: number | null;
  monthly_revenue_paisa: number;
  monthly_variable_cost_paisa: number;
  monthly_fixed_cost_paisa: number;
  monthly_net_profit_paisa: number;
  annual_net_profit_paisa: number;
}

export interface EconomicsSimulateCore {
  schema: typeof ECONOMICS_SCHEMA;
  policy: typeof ECONOMICS_POLICY;
  simulation_only: true;
  posting_locked: true;
  authorization: false;
  execution: 'NOT_RUN';
  zero_ai_calls: true;
  safety_boundary: EconomicsSafetyBoundary;
  product_name: string;
  base: EconomicsScenarioResult;
  scenarios: EconomicsScenarioResult[];
  scenario_csv: string;
}

export interface EconomicsSimulateResponse extends EconomicsSimulateCore {
  input_sha256: string;
  computed_at: number;
}

function divRoundBigInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) return 0;
  const sign = numerator < 0n ? -1n : 1n;
  const absNum = numerator < 0n ? -numerator : numerator;
  return Number(sign * ((absNum + denominator / 2n) / denominator));
}

function ceilDivBigInt(numerator: bigint, denominator: bigint): number {
  if (numerator <= 0n) return 0;
  return Number((numerator + denominator - 1n) / denominator);
}

function computeScenario(
  id: ScenarioId,
  input: EconomicsSimulateInput,
  volumeBps: number,
  wastageDeltaBps: number,
  priceDeltaBps: number,
): EconomicsScenarioResult {
  const units = Math.max(
    1,
    divRoundBigInt(BigInt(input.expected_monthly_units) * BigInt(volumeBps), 10_000n),
  );
  const sellingPrice = Math.max(
    1,
    divRoundBigInt(BigInt(input.selling_price_paisa) * BigInt(10_000 + priceDeltaBps), 10_000n),
  );
  const wastageBps = Math.min(9_500, Math.max(0, input.bom_wastage_bps + wastageDeltaBps));
  const wastageCost = divRoundBigInt(BigInt(input.material_cost_paisa) * BigInt(wastageBps), 10_000n);
  const unitCogs =
    input.material_cost_paisa + wastageCost + input.packaging_cost_paisa + input.direct_labor_paisa;
  const unitVariable = unitCogs + input.delivery_marketing_paisa;
  const contributionMargin = sellingPrice - unitVariable;
  const grossMarginBps = divRoundBigInt(BigInt(sellingPrice - unitCogs) * 10_000n, BigInt(sellingPrice));
  const contributionMarginBps = divRoundBigInt(BigInt(contributionMargin) * 10_000n, BigInt(sellingPrice));

  let breakEvenStatus: BreakEvenStatus;
  let breakEvenUnits: number | null;
  let breakEvenRevenue: number | null;

  if (contributionMargin <= 0) {
    breakEvenStatus = 'UNREACHABLE';
    breakEvenUnits = null;
    breakEvenRevenue = null;
  } else {
    breakEvenStatus = 'REACHABLE';
    breakEvenUnits = ceilDivBigInt(BigInt(input.monthly_fixed_cost_paisa), BigInt(contributionMargin));
    breakEvenRevenue = Number(BigInt(breakEvenUnits) * BigInt(sellingPrice));
  }

  const monthlyRevenue = Number(BigInt(units) * BigInt(sellingPrice));
  const monthlyVariableCost = Number(BigInt(units) * BigInt(unitVariable));
  const monthlyNetProfit = monthlyRevenue - monthlyVariableCost - input.monthly_fixed_cost_paisa;
  const annualNetProfit = monthlyNetProfit * 12;

  return {
    id,
    monthly_units: units,
    selling_price_paisa: sellingPrice,
    wastage_bps: wastageBps,
    wastage_cost_paisa: wastageCost,
    unit_cogs_paisa: unitCogs,
    unit_variable_cost_paisa: unitVariable,
    contribution_margin_paisa: contributionMargin,
    gross_margin_bps: grossMarginBps,
    contribution_margin_bps: contributionMarginBps,
    break_even_status: breakEvenStatus,
    break_even_units: breakEvenUnits,
    break_even_revenue_paisa: breakEvenRevenue,
    monthly_revenue_paisa: monthlyRevenue,
    monthly_variable_cost_paisa: monthlyVariableCost,
    monthly_fixed_cost_paisa: input.monthly_fixed_cost_paisa,
    monthly_net_profit_paisa: monthlyNetProfit,
    annual_net_profit_paisa: annualNetProfit,
  };
}

/** Runs exact integer-paisa + basis-point unit economics and 3-scenario sensitivity simulation. */
export function simulateUnitEconomics(input: EconomicsSimulateInput): EconomicsSimulateCore {
  const base = computeScenario('base', input, 10_000, 0, 0);
  const conservative = computeScenario(
    'conservative',
    input,
    input.conservative_volume_bps ?? 8_000,
    input.conservative_wastage_delta_bps ?? 200,
    0,
  );
  const growth = computeScenario(
    'growth',
    input,
    input.growth_volume_bps ?? 12_500,
    0,
    input.growth_price_delta_bps ?? 0,
  );

  const scenarios = [base, conservative, growth];
  const csvRows = scenarios.map((sc) => [
    input.product_name,
    sc.id,
    String(sc.monthly_units),
    formatPaisa(sc.selling_price_paisa),
    String(sc.wastage_bps),
    formatPaisa(sc.unit_cogs_paisa),
    formatPaisa(sc.contribution_margin_paisa),
    String(sc.gross_margin_bps),
    sc.break_even_status,
    sc.break_even_units === null ? 'UNREACHABLE' : String(sc.break_even_units),
    formatPaisa(sc.monthly_revenue_paisa),
    formatPaisa(sc.monthly_net_profit_paisa),
    formatPaisa(sc.annual_net_profit_paisa),
  ]);

  const scenarioCsv = toFormulaSafeCsv(
    [
      'product_name',
      'scenario',
      'monthly_units',
      'selling_price_bdt',
      'wastage_bps',
      'unit_cogs_bdt',
      'contribution_margin_bdt',
      'gross_margin_bps',
      'break_even_status',
      'break_even_units',
      'monthly_revenue_bdt',
      'monthly_net_profit_bdt',
      'annual_net_profit_bdt',
    ],
    csvRows,
  );

  return {
    schema: ECONOMICS_SCHEMA,
    policy: ECONOMICS_POLICY,
    simulation_only: true,
    posting_locked: true,
    authorization: false,
    execution: 'NOT_RUN',
    zero_ai_calls: true,
    safety_boundary: ECONOMICS_SAFETY_BOUNDARY,
    product_name: input.product_name,
    base,
    scenarios,
    scenario_csv: scenarioCsv,
  };
}

const ALLOWED_KEYS = new Set([
  'product_name',
  'selling_price_paisa',
  'material_cost_paisa',
  'bom_wastage_bps',
  'packaging_cost_paisa',
  'direct_labor_paisa',
  'delivery_marketing_paisa',
  'monthly_fixed_cost_paisa',
  'expected_monthly_units',
  'conservative_volume_bps',
  'conservative_wastage_delta_bps',
  'growth_volume_bps',
  'growth_price_delta_bps',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function intInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
}

/** Strict request validator for POST /api/v1/admin/business/economics-simulate. */
export function validateEconomicsSimulateRequest(raw: unknown): EconomicsSimulateInput | null {
  if (!isPlainObject(raw)) return null;
  for (const k of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(k)) return null;
  }

  const productName = raw['product_name'];
  if (typeof productName !== 'string') return null;
  const cleanName = productName.trim();
  if (cleanName.length < 2 || cleanName.length > 120) return null;

  const selling = raw['selling_price_paisa'];
  const material = raw['material_cost_paisa'];
  const wastage = raw['bom_wastage_bps'];
  const packaging = raw['packaging_cost_paisa'];
  const labor = raw['direct_labor_paisa'];
  const delivery = raw['delivery_marketing_paisa'];
  const fixed = raw['monthly_fixed_cost_paisa'];
  const units = raw['expected_monthly_units'];

  if (!intInRange(selling, 1, MAX_ABS_PAISA)) return null;
  if (!intInRange(material, 0, MAX_ABS_PAISA)) return null;
  if (!intInRange(wastage, 0, 5_000)) return null;
  if (!intInRange(packaging, 0, MAX_ABS_PAISA)) return null;
  if (!intInRange(labor, 0, MAX_ABS_PAISA)) return null;
  if (!intInRange(delivery, 0, MAX_ABS_PAISA)) return null;
  if (!intInRange(fixed, 0, MAX_ABS_PAISA)) return null;
  if (!intInRange(units, 1, MAX_MONTHLY_UNITS)) return null;

  const consVol = raw['conservative_volume_bps'];
  const consWastage = raw['conservative_wastage_delta_bps'];
  const growVol = raw['growth_volume_bps'];
  const growPrice = raw['growth_price_delta_bps'];

  if (consVol !== undefined && !intInRange(consVol, 1_000, 10_000)) return null;
  if (consWastage !== undefined && !intInRange(consWastage, 0, 3_000)) return null;
  if (growVol !== undefined && !intInRange(growVol, 10_000, 50_000)) return null;
  if (growPrice !== undefined && !intInRange(growPrice, -2_000, 5_000)) return null;

  return {
    product_name: cleanName,
    selling_price_paisa: selling,
    material_cost_paisa: material,
    bom_wastage_bps: wastage,
    packaging_cost_paisa: packaging,
    direct_labor_paisa: labor,
    delivery_marketing_paisa: delivery,
    monthly_fixed_cost_paisa: fixed,
    expected_monthly_units: units,
    ...(consVol !== undefined ? { conservative_volume_bps: consVol } : {}),
    ...(consWastage !== undefined ? { conservative_wastage_delta_bps: consWastage } : {}),
    ...(growVol !== undefined ? { growth_volume_bps: growVol } : {}),
    ...(growPrice !== undefined ? { growth_price_delta_bps: growPrice } : {}),
  };
}

/** 100% synthetic consumer-product demo preset for owner testing. */
export const SYNTHETIC_ECONOMICS_DEMO: Readonly<EconomicsSimulateInput> =
  Object.freeze<EconomicsSimulateInput>({
    product_name: 'Synthetic Herbal Attar 30ml (Demo)',
    selling_price_paisa: 45_000, // 450.00 BDT
    material_cost_paisa: 14_000, // 140.00 BDT
    bom_wastage_bps: 450, // 4.50%
    packaging_cost_paisa: 4_500, // 45.00 BDT
    direct_labor_paisa: 2_500, // 25.00 BDT
    delivery_marketing_paisa: 6_000, // 60.00 BDT
    monthly_fixed_cost_paisa: 18_000_000, // 180,000.00 BDT
    expected_monthly_units: 1_800,
    conservative_volume_bps: 8_000,
    conservative_wastage_delta_bps: 200,
    growth_volume_bps: 12_500,
    growth_price_delta_bps: 500,
  });
