export type FilingStatus =
  | "single"
  | "married_joint"
  | "head_of_household"
  | "married_separate";

export type StateTaxType = "none" | "flat" | "graduated";

/** A tax year the calculator carries figures for. Registered in `lib/taxData.ts`. */
export type TaxYear = 2025 | 2026;

/**
 * A bracket exactly as it appears in the JSON, following the IRS table
 * convention where `min` sits one dollar above the previous bracket's `max`.
 * Never hand these to the engine — run them through `normalizeBrackets` first.
 */
export interface RawBracket {
  rate: number;
  min: number;
  max: number | null;
}

/**
 * A bracket with half-open `[min, max)` bounds, so consecutive brackets meet
 * exactly and no dollar falls through a boundary. `max: null` is open-ended.
 */
export interface Bracket {
  rate: number;
  min: number;
  max: number | null;
}

// ---------------------------------------------------------------- data files

export interface FederalTaxData {
  tax_year: number;
  /** ISO date (YYYY-MM-DD) the figures last changed; stamped by scripts/update-tax-rates.mjs. */
  last_updated: string;
  source: string;
  notes: string;
  ordinary_income_tax: {
    filing_statuses: Record<
      FilingStatus,
      { name: string; standard_deduction: number; brackets: RawBracket[] }
    >;
  };
  long_term_capital_gains_and_qualified_dividends: {
    notes: string;
    filing_statuses: Record<FilingStatus, { brackets: RawBracket[] }>;
  };
  net_investment_income_tax: {
    name: string;
    rate: number;
    notes: string;
    magi_thresholds: Record<FilingStatus, number>;
  };
  additional_medicare_tax: {
    name: string;
    rate: number;
    notes: string;
    wage_thresholds: Record<FilingStatus, number>;
  };
  personal_exemption: { amount: number; notes: string };
  charitable_deduction_limits: {
    notes: string;
    cash_public_charity_agi_limit: number;
    /** Share of AGI an itemized gift must clear before it deducts; 0 before 2026. */
    agi_floor: number;
  };
  itemized_deduction_limit: {
    name: string;
    notes: string;
    /** Most an itemized dollar can save in the top bracket (0.35 from 2026); null before the cap. */
    benefit_rate_cap: number | null;
  };
  self_employment_tax: {
    name: string;
    notes: string;
    net_earnings_factor: number;
    social_security_rate: number;
    medicare_rate: number;
    social_security_wage_base: number;
    minimum_net_earnings: number;
  };
  fica_employee: {
    name: string;
    notes: string;
    social_security_rate: number;
    medicare_rate: number;
  };
  child_tax_credit: {
    name: string;
    notes: string;
    amount_per_child: number;
    refundable_limit: number;
    other_dependent_credit: number;
    phaseout_step: number;
    phaseout_per: number;
    magi_thresholds: Record<FilingStatus, number>;
  };
  social_security_benefits: {
    name: string;
    notes: string;
    base_amounts: Record<FilingStatus, number>;
    adjusted_base_amounts: Record<FilingStatus, number>;
    adjustment_amounts: Record<FilingStatus, number>;
    lower_tier_rate: number;
    upper_tier_rate: number;
  };
}

export interface RawStateEntry {
  name: string;
  tax_type: StateTaxType;
  /** Present for `flat` states; `none` states carry a literal 0. */
  rate?: number;
  /** Present for `graduated` states only. Single-filer schedule. */
  brackets?: RawBracket[];
  /** Single filer's base standard deduction, before any income phase-out. 0 if none. */
  standard_deduction: number;
  /** Single filer's own exemption where it is a deduction from income. 0 if none or a credit. */
  personal_exemption: number;
  /** How the standard deduction shrinks with AGI. Absent where it doesn't. */
  standard_deduction_phaseout?: PhaseoutPoint[];
  /** How the personal exemption shrinks with AGI. Absent where it doesn't. */
  personal_exemption_phaseout?: PhaseoutPoint[];
  /** False where a single filer has no route to deduct a gift to a 501(c)(3). */
  charitable_deduction: boolean;
  /** Why a gift does not lower this state's tax. Shown on the results screen. */
  note?: string;
  /** The primary document these figures were taken from. */
  source?: string;
}

/**
 * One point on an income phase-out: the amount allowed at this AGI. The
 * engine interpolates between points and holds the end values beyond them, so
 * a straight-line phase-out is two points and a cliff is two points a dollar apart.
 */
export interface PhaseoutPoint {
  agi: number;
  amount: number;
}

export interface StateTaxData {
  jurisdiction_year: number;
  source: string;
  notes: string;
  /** Keyed by two-letter postal code. */
  states: Record<string, RawStateEntry>;
}

// ------------------------------------------------------------ resolved state

/** A state after the loader has keyed it, normalized it, and annotated it. */
export interface StateTaxEntry {
  code: string;
  name: string;
  tax_type: StateTaxType;
  rate?: number;
  /** Normalized half-open brackets. Empty for `none` and `flat` states. */
  brackets: Bracket[];
  /** Single filer's base standard deduction, in dollars. 0 where the state has none. */
  standardDeduction: number;
  standardDeductionPhaseout: PhaseoutPoint[];
  /** Single filer's base personal exemption, in dollars, where it is a deduction. */
  personalExemption: number;
  personalExemptionPhaseout: PhaseoutPoint[];
  /** False where the state grants no deduction for charitable contributions. */
  allowsCharitableDeduction: boolean;
  /** Caveat surfaced in the UI for this specific state, if any. */
  note?: string;
}

// ----------------------------------------------------------------- results

/** One line of the "which bracket contributed what" audit trail. */
export interface BracketSlice {
  rate: number;
  min: number;
  max: number | null;
  /** Portion of taxable income that landed inside this bracket. */
  amountInBracket: number;
  tax: number;
}

export interface ProgressiveResult {
  tax: number;
  slices: BracketSlice[];
  /** Blended rate across all taxable income. */
  effectiveRate: number;
  /** Rate on the next dollar earned. */
  marginalRate: number;
}

/**
 * Where a year's money came from, grouped by *tax treatment* rather than by
 * form number — several forms can share a treatment, and one form (1099-DIV)
 * can straddle two. Collapsing these into one figure would change the answer.
 */
export interface IncomeSources {
  // — Earned income: ordinary rates, and payroll tax on top ——————————————

  /** W-2 wages. FICA withheld at source; ordinary rates for income tax. */
  wages: number;
  /** Gross 1099-NEC / Schedule C revenue, before expenses. Carries SE tax. */
  selfEmployment: number;

  // — Ordinary rates, no payroll tax ——————————————————————————————————

  /** 1099-R: IRA, 401(k) and pension distributions. */
  retirementDistributions: number;
  /** 1099-G unemployment compensation. */
  unemployment: number;
  /** Alimony (pre-2019 decrees), gambling, prizes, other ordinary receipts. */
  otherOrdinaryIncome: number;

  // — Passive & investment: ordinary rates, but inside the NIIT base ————

  /** Schedule E rental and royalty income, net of its own expenses. */
  rentalRoyalty: number;
  /** 1099-INT interest, ordinary 1099-DIV dividends, short-term gains. */
  otherInvestmentIncome: number;

  // — Preferential rates ————————————————————————————————————————————

  /** Long-term gains and qualified dividends — the 0/15/20% table. */
  longTermCapitalGains: number;

  // — Special treatment ——————————————————————————————————————————————

  /** SSA-1099 gross benefits. Only a formula-determined share is taxable. */
  socialSecurityBenefits: number;
  /** Municipal bond interest: untaxed federally, but it still counts toward
   *  the Social Security provisional-income test. */
  taxExemptInterest: number;
}

/** How much of the year's Social Security benefits ended up being taxable. */
export interface SocialSecurityTaxability {
  /** Benefits received, at face value. */
  benefits: number;
  /** AGI excluding benefits, plus tax-exempt interest, plus half the benefits. */
  provisionalIncome: number;
  /** The portion that lands in taxable income. */
  taxable: number;
  /** 0–1 share of benefits that turned out to be taxable. */
  taxableShare: number;
}

export interface Dependents {
  /** Under 17 at year end — worth the full Child Tax Credit. */
  qualifyingChildren: number;
  /** Everyone else you claim — worth the smaller Other Dependent Credit. */
  otherDependents: number;
}

/** The payroll-style taxes that sit outside the income-tax brackets. */
export interface SelfEmploymentTax {
  /** 92.35% of net SE profit — the base the rates actually apply to. */
  netEarnings: number;
  socialSecurity: number;
  medicare: number;
  total: number;
  /** Half the total, deductible above the line under IRC 164(f). */
  deductiblePortion: number;
}

export interface CreditBreakdown {
  /** Credit earned before the income phaseout. */
  gross: number;
  /** Amount lost to the MAGI phaseout. */
  phasedOut: number;
  /** Credit surviving the phaseout, before the income-tax ceiling. */
  available: number;
  /** Actually subtracted — a non-refundable credit cannot pass zero tax. */
  applied: number;
}

export interface ScenarioBreakdown {
  label: string;
  /** Charitable amount actually subtracted before tax in this scenario. */
  donationApplied: number;
  /** Adjusted gross income: every source, less the deductible half of SE tax. */
  agi: number;
  /** Everything subtracted from AGI to reach federal taxable income. */
  federalDeduction: number;
  /** Itemized deductions disallowed by the 35% cap (IRC 68, from 2026); already out of `federalDeduction`. */
  itemizedDeductionReduction: number;
  /** Federal income tax, before credits, that the 35% cap adds to this return. */
  deductionCapClawback: number;
  federalTaxableIncome: number;
  /** The state standard deduction allowed at this AGI, after any phase-out. */
  stateStandardDeduction: number;
  /** The state personal exemption allowed at this AGI, after any phase-out. */
  statePersonalExemption: number;
  /** State standard deduction or itemized total, plus the personal exemption. */
  stateDeduction: number;
  stateTaxableIncome: number;
  /** Taxable income taxed at ordinary rates (total less the gains on top). */
  ordinaryTaxableIncome: number;
  /** Taxable income taxed at preferential long-term gains rates. */
  gainsTaxableIncome: number;
  federal: ProgressiveResult;
  /** Tax on the long-term gains slice, stacked above ordinary income. */
  capitalGains: ProgressiveResult;
  state: ProgressiveResult;
  selfEmployment: SelfEmploymentTax;
  socialSecurity: SocialSecurityTaxability;
  /** FICA withheld from W-2 wages — the employee share only. */
  ficaWithheld: number;
  additionalMedicare: number;
  netInvestmentIncomeTax: number;
  credits: CreditBreakdown;
  /** Federal income tax after credits, excluding SE/NIIT/Medicare surtaxes. */
  federalIncomeTax: number;
  /** Every federal tax added together. */
  totalFederalTax: number;
  totalTax: number;
  /** Total income minus total tax, before the donation leaves your hands. */
  afterTaxIncome: number;
  /** What you actually retain: after-tax income minus the donation you gave. */
  retainedAfterGiving: number;
}

export interface KhumsBreakdown {
  /** 1/5 of net profit. */
  obligation: number;
  /** Donation counted against the obligation (never more than the obligation). */
  fulfilled: number;
  /** Obligation still outstanding. */
  remaining: number;
  /** Donation above and beyond the obligation (sadaqah / extra giving). */
  surplus: number;
  /** 0–1 share of the obligation covered by the donation. */
  coverage: number;
}

export interface BracketTarget {
  /** Marginal federal rate the donor currently sits in. */
  currentRate: number;
  /** Marginal federal rate one bracket down. */
  targetRate: number;
  /** Total donation (not incremental) that lands taxable income at the bracket floor. */
  targetDonation: number;
  /** How much more to give, on top of what's already entered, to get there. */
  additionalDonationNeeded: number;
}

export interface TaxComparison {
  /** The year whose federal figures produced every number here. */
  taxYear: TaxYear;
  /** Year of the state schedules applied — trails `taxYear` when that year's are missing. */
  stateTaxYear: number;
  /** The federal standard deduction for this year and filing status. */
  federalStandardDeduction: number;
  netProfit: number;
  donationEntered: number;
  /** Donation after applying the federal AGI ceiling for cash gifts. */
  deductibleDonation: number;
  /** Donation above the AGI ceiling, carried forward up to five years. */
  donationCarryforward: number;
  /** Part of the gift lost to the 0.5%-of-AGI floor; 0 when the floor is off. */
  charitableFloorAmount: number;
  agiLimitAmount: number;
  /** The AGI share the ceiling used for this charity and asset combination. */
  charitableLimitRate: number;
  khums: KhumsBreakdown;
  /** Null once already in the lowest federal bracket — there's nowhere lower to go. */
  bracketTarget: BracketTarget | null;
  scenarioA: ScenarioBreakdown;
  scenarioB: ScenarioBreakdown;
  /** scenarioA.totalTax − scenarioB.totalTax. */
  taxSavings: number;
  /**
   * How much less the gift saves because of the 35% cap: scenario B's clawback
   * less scenario A's. Already inside `taxSavings`; 0 when the cap never bites.
   */
  deductionCapCost: number;
  /** Donation minus the tax it saved you — the real out-of-pocket cost. */
  netCostOfGiving: number;
  /** taxSavings / donation, i.e. the share of the gift the tax code absorbs. */
  givingDiscount: number;
  stateAllowsCharitableDeduction: boolean;
  stateEntry: StateTaxEntry;
}

/**
 * How the charitable deduction stacks against the standard deduction.
 * - `stacked`   — subtract both (the model requested in the project brief).
 * - `itemized`  — IRS rule: take the greater of the standard deduction or the
 *                 itemized total.
 */
export type DeductionMode = "stacked" | "itemized";

/** Who receives the gift. Drives which AGI ceiling applies. */
export type CharityType = "public" | "private";

/** What is being given: cash, or long-term appreciated property. */
export type PropertyType = "cash" | "appreciated_property";

/** The answers behind Quick Estimate Mode. */
export interface QuickEstimateInput {
  /** Adjusted gross income — last year's figure or a provisional one. */
  agi: number;
  /** Itemized deductions other than the gift (mortgage interest, SALT…). */
  itemizedExpenses: number;
  donationAmount: number;
  charityType: CharityType;
  propertyType: PropertyType;
}

/** How a gift fares against its AGI ceiling. */
export interface CharitableLimit {
  /** Share of AGI this kind of gift may deduct in one year. */
  rate: number;
  /** rate × AGI, in dollars. */
  ceiling: number;
  /** The part of the gift that fits under the ceiling. */
  deductible: number;
  /** The part above the ceiling; carries forward up to five years. */
  carryforward: number;
}

export interface CalculatorInput {
  /** Which year's brackets, deductions and thresholds to apply. */
  taxYear: TaxYear;
  income: IncomeSources;
  /** Business expenses, deducted from self-employment revenue only. */
  expenses: number;
  donation: number;
  filingStatus: FilingStatus;
  stateCode: string;
  deductionMode: DeductionMode;
  dependents: Dependents;
  /**
   * Apply the floor on itemized charitable gifts (0.5% of AGI from 2026, none
   * before): only the part of the gift above it is deductible. Opt-in so the
   * detailed flow, which does not model it, keeps its existing numbers.
   */
  applyCharitableFloor?: boolean;
  /** Receiving organization; defaults to a public charity. */
  charityType?: CharityType;
  /** Gift type; defaults to cash. */
  propertyType?: PropertyType;
  /**
   * Non-charitable itemized deductions. Counted only in `itemized` mode, where
   * the gift is added to them before comparing against the standard deduction.
   */
  otherItemizedDeductions?: number;
}
