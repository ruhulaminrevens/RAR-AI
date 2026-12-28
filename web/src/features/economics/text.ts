import type { BreakEvenStatus, ScenarioId } from '../../../../shared/business/economicsSimulator';
import { useI18n } from '../../lib/i18n';

export const ECONOMICS_EN = {
  title: 'Business OS Economics Simulator',
  description:
    'Exact integer-paisa unit economics, BOM wastage coupling, break-even analysis, and 3-scenario sensitivity simulation.',
  standingNote:
    'Simulation only · Posting locked · Zero AI calls · Zero D1 writes · P3 secrets are blocked before computing.',
  loadDemo: 'Load synthetic demo',
  simulate: 'Run simulation',
  simulating: 'Simulating…',
  downloadCsv: 'Download CSV',
  printA4: 'Print A4 report',
  retry: 'Try again',
  inputsSection: 'Unit cost & volume assumptions',
  inputsDescription:
    'All BDT inputs accept ASCII or Bengali digits (০–৯) and convert to exact integer paisa.',
  productLabel: 'Product / SKU label',
  sellingLabel: 'Selling price (BDT)',
  materialLabel: 'Base BOM material cost (BDT)',
  wastageBpsLabel: 'BOM wastage (bps, 100 = 1%)',
  packagingLabel: 'Packaging cost (BDT)',
  laborLabel: 'Direct labor (BDT)',
  deliveryLabel: 'Delivery & marketing / unit (BDT)',
  fixedCostLabel: 'Monthly fixed cost (BDT)',
  unitsLabel: 'Expected monthly units',
  summarySection: 'Base scenario unit economics',
  summaryDescription: 'Computed in exact integer paisa and basis points with SHA-256 input binding.',
  kpiUnitCogs: 'Unit COGS (incl. wastage)',
  kpiContribution: 'Contribution margin / unit',
  kpiBreakEven: 'Break-even units / mo',
  kpiMonthlyProfit: 'Monthly net profit',
  kpiAnnualProfit: 'Annual net profit',
  kpiGrossMarginSuffix: 'gross margin',
  kpiWastageSuffix: 'wastage',
  hashLabel: 'Input SHA-256',
  scenariosSection: '3-Scenario sensitivity comparison',
  scenariosDescription: 'Base vs Conservative (-20% vol, +2% wastage) vs Growth (+25% vol).',
  scenariosCaption: 'Unit economics 3-scenario sensitivity table',
  colScenario: 'Scenario',
  colUnits: 'Units / mo',
  colPrice: 'Price (BDT)',
  colCogs: 'COGS (BDT)',
  colMargin: 'Contrib. / unit',
  colBreakEven: 'Break-even',
  colMonthlyProfit: 'Monthly profit (BDT)',
  colAnnualProfit: 'Annual profit (BDT)',
  scenarios: {
    base: 'Base',
    conservative: 'Conservative',
    growth: 'Growth',
  } satisfies Record<ScenarioId, string>,
  breakEvenStatus: {
    REACHABLE: 'Reachable',
    UNREACHABLE: 'UNREACHABLE',
  } satisfies Record<BreakEvenStatus, string>,
  clientErrorInvalid: 'Enter a valid product name, positive price/units, and non-negative BDT cost fields.',
  p3BlockedDetail:
    'Sensitive secret-like text was detected and refused (422 P3_BLOCKED). Remove keys, tokens, or passwords and try again.',
  printHeading: 'RAR-AI Business OS — Unit Economics & Sensitivity Simulation Report',
} as const;

export type EconomicsText = {
  [K in keyof typeof ECONOMICS_EN]: (typeof ECONOMICS_EN)[K] extends Record<string, string>
    ? { [P in keyof (typeof ECONOMICS_EN)[K]]: string }
    : string;
};

export const ECONOMICS_BN: EconomicsText = {
  title: 'বিজনেস OS অর্থনীতি সিমুলেটর',
  description:
    'পূর্ণসংখ্যা পয়সায় ইউনিট ইকোনমিক্স, BOM ওয়েস্টেজ প্রভাব, ব্রেক-ইভেন বিশ্লেষণ এবং ৩-সিনারিও সেন্সিটিভিটি সিমুলেশন।',
  standingNote:
    'শুধু সিমুলেশন · পোস্টিং লকড · শূন্য AI কল · শূন্য D1 লেখা · হিসাবের আগেই P3 গোপন তথ্য আটকানো হয়।',
  loadDemo: 'সিন্থেটিক ডেমো লোড করুন',
  simulate: 'সিমুলেশন চালান',
  simulating: 'হিসাব চলছে…',
  downloadCsv: 'CSV ডাউনলোড',
  printA4: 'A4 প্রিন্ট রিপোর্ট',
  retry: 'আবার চেষ্টা করুন',
  inputsSection: 'একক খরচ ও বিক্রয় অনুমান',
  inputsDescription: 'সব টাকার ঘরে ইংরেজি বা বাংলা অঙ্ক (০–৯) দিলে তা নির্ভুল পয়সায় রূপান্তর হয়।',
  productLabel: 'পণ্য / SKU নাম',
  sellingLabel: 'বিক্রয়মূল্য (৳)',
  materialLabel: 'মূল BOM কাঁচামাল খরচ (৳)',
  wastageBpsLabel: 'BOM ওয়েস্টেজ (bps, ১০০ = ১%)',
  packagingLabel: 'প্যাকেজিং খরচ (৳)',
  laborLabel: 'প্রত্যক্ষ শ্রম খরচ (৳)',
  deliveryLabel: 'ডেলিভারি ও মার্কেটিং / একক (৳)',
  fixedCostLabel: 'মাসিক স্থির খরচ (৳)',
  unitsLabel: 'প্রত্যাশিত মাসিক একক',
  summarySection: 'বেস সিনারিও ইউনিট ইকোনমিক্স',
  summaryDescription: 'SHA-256 ইনপুট বাইন্ডিংসহ পূর্ণসংখ্যা পয়সা ও বেসিস-পয়েন্টে গণনাকৃত।',
  kpiUnitCogs: 'একক COGS (ওয়েস্টেজসহ)',
  kpiContribution: 'কন্ট্রিবিউশন মার্জিন / একক',
  kpiBreakEven: 'ব্রেক-ইভেন একক / মাস',
  kpiMonthlyProfit: 'মাসিক নিট মুনাফা',
  kpiAnnualProfit: 'বার্ষিক নিট মুনাফা',
  kpiGrossMarginSuffix: 'গ্রস মার্জিন',
  kpiWastageSuffix: 'ওয়েস্টেজ',
  hashLabel: 'ইনপুট SHA-256',
  scenariosSection: '৩-সিনারিও সেন্সিটিভিটি তুলনা',
  scenariosDescription: 'বেস বনাম রক্ষণশীল (-২০% বিক্রয়, +২% ওয়েস্টেজ) বনাম প্রবৃদ্ধি (+২৫% বিক্রয়)।',
  scenariosCaption: 'ইউনিট ইকোনমিক্স ৩-সিনারিও সেন্সিটিভিটি সারণি',
  colScenario: 'সিনারিও',
  colUnits: 'একক / মাস',
  colPrice: 'মূল্য (৳)',
  colCogs: 'COGS (৳)',
  colMargin: 'মার্জিন / একক',
  colBreakEven: 'ব্রেক-ইভেন',
  colMonthlyProfit: 'মাসিক মুনাফা (৳)',
  colAnnualProfit: 'বার্ষিক মুনাফা (৳)',
  scenarios: {
    base: 'বেস',
    conservative: 'রক্ষণশীল',
    growth: 'প্রবৃদ্ধি',
  },
  breakEvenStatus: {
    REACHABLE: 'অর্জনযোগ্য',
    UNREACHABLE: 'অসম্ভব (UNREACHABLE)',
  },
  clientErrorInvalid: 'সঠিক পণ্যের নাম, ধনাত্মক মূল্য/একক এবং অ-ঋণাত্মক খরচের ঘর পূরণ করুন।',
  p3BlockedDetail:
    'গোপন তথ্যের মতো লেখা ধরা পড়েছে (422 P3_BLOCKED)। কী, টোকেন বা পাসওয়ার্ড সরিয়ে আবার চেষ্টা করুন।',
  printHeading: 'RAR-AI বিজনেস OS — ইউনিট ইকোনমিক্স ও সেন্সিটিভিটি সিমুলেশন রিপোর্ট',
};

export function useEconomicsText(): EconomicsText {
  const { locale } = useI18n();
  return locale === 'bn' ? ECONOMICS_BN : ECONOMICS_EN;
}
