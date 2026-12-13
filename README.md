# OptimaTax

A client-side US tax visualizer, legal donation optimizer, and Islamic *khums* integration calculator.

A five-step wizard asks where you file and what you earned, shows you the bill, then offers to route your khums through a 501(c)(3) — and charts what that does to the bill. No server, no API, no data leaves the browser.

The interface is light-mode only and built on [shadcn/ui](https://ui.shadcn.com) (radix-nova preset) over Tailwind v4.

---

## The five steps

| Step | Asks for | Shows |
| --- | --- | --- |
| **1 · State** | State of residence (type-ahead by name *or* code — "NY", "new y"), filing status | — |
| **2 · Income** | W-2 wages, 1099 revenue, business expenses, investment income | Running total income; *Calculate my tax* stays disabled until there is some |
| **3 · Your tax** | — | The bill as it stands, split federal / state, and a *Give to a 501(c)(3)* button |
| **4 · Giving** | Donation amount, deduction model | Khums due, a *Give exactly this* shortcut, and a live verdict on whether the amount covers it |
| **5 · Results** | — | Which option is cheaper, the chart, and the detail below |

Steps already visited stay clickable in the progress bar, so any answer is one tap away.

The screens carry no explanatory prose — the controls and their live figures are the explanation. Detail that most people never need (bracket walkthroughs, the deduction model, scope caveats) sits behind collapsed disclosures.

---

## What it does

**Total income** — every source below at face value, less business expenses. Note this deliberately includes money the IRS never taxes (municipal interest, the untaxed share of Social Security): khums is owed on real surplus, not on taxable income, so the khums base and AGI are different figures on purpose.

**Income taxed by source, not in aggregate**, because each obeys a different rule:

| Source | Form | What it carries |
| --- | --- | --- |
| Wages | W-2 | Ordinary brackets + the employee half of FICA (6.2% + 1.45%, Social Security capped at the wage base) |
| Self-employment | 1099-NEC / Sch C | Ordinary brackets + SECA at 15.3% on 92.35% of profit; half of it deducted above the line. W-2 wages fill the Social Security cap first |
| Retirement distributions | 1099-R | Ordinary brackets. No payroll tax, and **excluded from the NIIT base** by IRC 1411(c) |
| Unemployment | 1099-G | Ordinary brackets, no payroll tax |
| Alimony, gambling, prizes | various | Ordinary brackets, no payroll tax |
| Rental & royalty | Sch E | Ordinary brackets, no SE tax, but **inside the NIIT base** |
| Interest, ordinary dividends, short-term gains | 1099-INT / 1099-DIV / 1099-B | Ordinary brackets, inside the NIIT base |
| Long-term gains & qualified dividends | 1099-B / 1099-DIV | The 0/15/20% table, *stacked on top of* ordinary income — so ordinary earnings push gains into higher gain brackets |
| Social Security benefits | SSA-1099 | 0%, up to 50%, or up to 85% taxable, decided by the provisional-income test below |
| Municipal bond interest | 1099-INT box 8 | Never taxed federally — but still counts toward provisional income |

**Social Security (IRC 86)** — benefits are not taxed on their own merits but on *provisional income*: everything else you earned, plus otherwise-tax-free municipal interest, plus half the benefits. Below $25,000 (single) / $32,000 (joint) nothing is taxable; past $34,000 / $44,000 the taxable share climbs toward 85% and stops there. None of these thresholds has ever been indexed — they are fixed at their 1983/1993 values, which is why they catch more retirees every year.

**Surtaxes** — the 0.9% Additional Medicare Tax on earned income above the statutory threshold, and the 3.8% NIIT on the lesser of investment income or the MAGI overage.

**Dependents** — the Child Tax Credit at $2,200 per child under 17 and $500 per other dependent, reduced by $50 for each $1,000 of MAGI over the threshold. Applied as non-refundable: it reduces tax to zero and stops.

**Khums** — one fifth (20%) of total income, with a tracker showing how much of the obligation your donation covers, what remains outstanding, and how much you are giving beyond it as voluntary sadaqah.

**Scenario A (no donation)** — every tax above, on `AGI − standard deduction`.

**Scenario B (donation `x`)** — the same, with the charitable gift deducted before tax. Note that a gift lowers income tax only: self-employment tax and FICA are unaffected. Both scenarios include a chunk-by-chunk bracket walkthrough, so you can see exactly which slice of income was taxed at which rate.

**Optimization metrics** — the tax saved and the real out-of-pocket cost of the gift, with the winning option named outright on the results screen.

### The chart

Both scenarios sit on one shared scale as stacked horizontal bars, split federal / state. Two categorical series, so the pair was run through the data-viz validator against the white card surface: adjacent CVD ΔE 24.7 (protan) and normal-vision ΔE 33.6 clear the 8 / 15 floors, and both clear 3:1 contrast. The colors live as `--chart-1` / `--chart-2` in [app/globals.css](app/globals.css) — re-validate if you change them. A legend, direct totals at each bar tip, per-segment hover titles, and a *View as table* twin mean nothing is encoded by color alone.

### Two deduction models

Step 4 hides a **Stacked / IRS itemization** toggle behind *How the deduction stacks*, because the two produce materially different numbers:

| Mode | Federal deduction | Notes |
| --- | --- | --- |
| **Stacked** (default) | `standard deduction + donation` | The formula specified in the project brief. Simple to reason about, and generous. |
| **IRS itemization** | `max(standard deduction, donation)` | The actual federal rule under IRC §63(b) — you take the greater of the standard deduction or your itemized total, never both. Gifts smaller than the standard deduction produce no additional benefit. |

For figures that match what you would actually file, use **IRS itemization**.

### Accuracy guardrails already modeled

- **60% AGI ceiling** on cash gifts to public charities (IRC §170(b)(1)(A)). Anything above it is excluded from this year's deduction and flagged as a five-year carryforward.
- **States that allow no charitable deduction** — CT, IL, IN, MI, NJ, OH, PA, RI, WV. There, the donation lowers the federal bill only, and the UI says so.
- **State tax types** — 9 states with no income tax, 15 flat-rate states, 27 graduated jurisdictions (including DC).
- **Bracket boundary normalization** — see below.

### Bracket boundaries

Both JSON files list brackets the way the IRS prints them, with each `min` one dollar above the previous `max`:

```jsonc
{ "rate": 0.10, "min": 0,     "max": 12400 },
{ "rate": 0.12, "min": 12401, "max": 50400 }
```

Read literally, the dollar between 12,400 and 12,401 is taxed by neither bracket. `normalizeBrackets()` in [lib/taxData.ts](lib/taxData.ts) snaps each `min` down to the previous `max`, turning the schedule into contiguous half-open `[min, max)` ranges before the engine ever sees it. The effect is small but real — about $0.58 on a $200,000 single return — and it is what makes the output match IRS tables to the cent.

Keep the source files in IRS convention. Values can then be pasted straight from a Revenue Procedure without adjustment.

---

## Project structure

```
├── app/
│   ├── layout.tsx            Root layout, fonts, metadata
│   ├── page.tsx              Wizard shell: state, step routing, header
│   └── globals.css           Tailwind v4 entry, light-only theme tokens
├── components/
│   ├── ui/                   shadcn/ui primitives (generated — edit freely)
│   ├── ui-extras/
│   │   └── disclosure.tsx    <details> styled to match the cards
│   ├── wizard/
│   │   ├── stepper.tsx        Progress across the top; jump back to any step
│   │   ├── step-card.tsx      Shared step frame + Back/Continue footer
│   │   ├── money-field.tsx    Large currency input, formats as you type
│   │   ├── choice-group.tsx   Radio group drawn as tappable cards
│   │   ├── state-combobox.tsx Type-ahead state picker (name or postal code)
│   │   └── readout.tsx        The figure a step builds toward
│   ├── steps/
│   │   ├── step-place.tsx     1 · State, filing status & dependents
│   │   ├── step-income.tsx    2 · Income by source & expenses
│   │   ├── step-tax.tsx       3 · The bill, and the call to give
│   │   ├── step-giving.tsx    4 · Donation + khums coverage verdict
│   │   └── step-results.tsx   5 · Verdict, chart, and the detail below
│   └── results/
│       ├── tax-chart.tsx      Both cases on one scale + table view
│       ├── bracket-table.tsx  Chunk-by-chunk bracket audit trail
│       └── limitations.tsx    Scope and caveats
├── data/
│   ├── federal_tax_2025.json Filing statuses, standard deductions, brackets — one file per year
│   ├── federal_tax_2026.json
│   ├── state_tax_2025.json   50 states + DC: brackets, standard deduction, exemption — one file per year
│   └── state_tax_2026.json
└── lib/
    ├── types.ts              Shared types for the data files and results
    ├── taxData.ts            Typed imports + lookup helpers
    ├── tax.ts                The calculation engine (pure functions)
    └── format.ts             Currency, percent, and input formatting
```

### Data file shape

Each `federal_tax_<year>.json` nests each filing status under `ordinary_income_tax.filing_statuses`, and additionally carries long-term capital gains brackets, NIIT thresholds, Additional Medicare Tax thresholds, self-employment and FICA rates, the Child Tax Credit schedule, the charitable AGI ceiling and floor, and the personal exemption. All of these are wired into the engine; only the personal exemption sits unused, and it is $0 by statute anyway.

### Tax years

The **2025 | 2026** switch in the header picks which year's figures the engine applies. It sits above the answers: switching recomputes both flows from the same inputs, and *Start over* leaves it alone. Every function in `lib/tax.ts` that reads federal figures takes the year, and `CalculatorInput.taxYear` carries it into `buildComparison`.

[lib/taxData.ts](lib/taxData.ts) maps each year to its data files. To add a year: commit `data/federal_tax_<year>.json` and a matching `data/state_tax_<year>.json` by hand (`npm run update:rates` only refreshes a year that is already on file), add the year to `TaxYear` in [lib/types.ts](lib/types.ts), to `FEDERAL_TAX` and `STATE_TAX` in `lib/taxData.ts`, and to [lib/federalTaxData.check.ts](lib/federalTaxData.check.ts). The newest year is the default.

Each year has its own state file too. Should a year ever lack one, `STATE_TAX` can point it at another year's file; the results screen then names the year of the state schedules actually used.

Each `state_tax_<year>.json` is an object keyed by postal code, holding **single-filer figures only**:

```jsonc
"VA": {
  "name": "Virginia",
  "tax_type": "graduated",
  "brackets": [
    { "rate": 0.02, "min": 0, "max": 3000 },
    { "rate": 0.03, "min": 3001, "max": 5000 },
    { "rate": 0.05, "min": 5001, "max": 17000 },
    { "rate": 0.0575, "min": 17001, "max": null }
  ],
  "standard_deduction": 8750,
  "personal_exemption": 930,
  "charitable_deduction": true,
  "source": "https://www.tax.virginia.gov/sites/default/files/vatax-pdf/2025-760-instructions.pdf"
}
```

A `max` of `null` marks the open-ended top bracket. `none` states carry `rate: 0` and no brackets; `flat` states carry a `rate` and no brackets. A 0% band at the bottom of a state's own rate schedule (Idaho, Mississippi, Ohio…) is a bracket with `rate: 0`.

- `standard_deduction` is the single filer's base amount. States that build on the federal deduction carry the dollar figure they actually allow that year.
- `standard_deduction_phaseout` / `personal_exemption_phaseout`, where present, list `{ agi, amount }` points: the engine interpolates between them and holds the end values beyond, so a straight-line phase-out is two points and a cliff is two points a dollar apart (`phasedAmount` in `lib/tax.ts`).
- `personal_exemption` counts only where the exemption is a deduction from income. Where it is a credit (California, Oregon, Nebraska…) it is `0` here.
- `charitable_deduction` is `false` where a single filer has no route to deduct a gift — no itemized deductions and no charitable subtraction. It is per year because states repeal and restore it.

[lib/taxData.ts](lib/taxData.ts) resolves each raw entry into a `StateTaxEntry`: postal code added, brackets normalized. The engine then stacks the state's standard deduction against the gift exactly as it does federally, and takes the exemption off on top.

### The engine

`lib/tax.ts` is pure and side-effect free — safe to run on every keystroke.

```ts
calculateProgressiveTax(taxableIncome, brackets) // walks brackets chunk by chunk
calculateFederalTax(taxableIncome, status, year) // reads federal_tax_<year>.json
calculateStateTax(taxableIncome, state)          // dispatches on tax_type
calculateNetProfit(income, expenses)             // floored at zero
calculateKhums(netProfit, donation)              // 1/5 obligation + coverage
buildComparison(input)                           // both scenarios + metrics
```

Flat-rate states are modeled as a one-bracket schedule, so flat and graduated states share the same result shape and the same breakdown UI.

---

## Running it

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
npm run lint
```

Requires Node 18.18+.

### Worked example

California · single · W-2 wages $100,000 · donation $20,000 · stacked mode · 2026 rates:

| | Scenario A | Scenario B |
| --- | --- | --- |
| Federal taxable income ($16,100 standard deduction) | $83,900 | $63,900 |
| Federal income tax | $13,170 | $8,770 |
| California taxable income ($5,900 standard deduction) | $94,100 | $74,100 |
| California tax | $5,069 | $3,223 |
| FICA | $7,650 | $7,650 |
| **Total tax** | **$25,889** | **$19,643** |

Tax saved: **$6,246**. Real cost of the $20,000 gift: **$13,754** — an effective 31.2% discount. On 2025 rates the same inputs save $6,260.

---

## Scope and limitations

This is an educational estimator, not tax or religious advice.

- **No QBI deduction.** Section 199A can shelter up to 20% of qualified business income, and it is not modeled — so self-employed filers will see federal tax *overstated*. This is the largest remaining gap.
- **No AMT, and no credits beyond the dependent ones.** No EITC, education, energy, or foreign tax credits; no deduction phaseouts other than the CTC's.
- **The Additional Child Tax Credit is not refunded.** Dependent credits reduce tax to zero and stop, so a low-income filer's refund is understated rather than overstated.
- **Business losses do not offset other income.** If expenses exceed self-employment revenue the business simply contributes zero, rather than reducing wage income.
- **No K-1 / partnership income.** Whether a K-1 share carries self-employment tax depends on the entity and on whether the partner is active, which this calculator cannot infer. Enter the ordinary portion under *Other income* and the passive portion under *Rental & royalty*, whichever fits.
- **Married-filing-separately Social Security is modeled at the harsher base of $0**, per IRC 86(c)(1)(C), which applies to a spouse who lived with their partner at any point in the year. A separated filer who lived apart all year gets the single thresholds and will see benefits overstated as taxable here.
- **No senior deduction or age input.** OBBBA's $6,000 deduction for filers 65+ is not modeled.
- **State brackets are single-filer schedules, applied to every filing status.** The dataset carries no married-filing-jointly thresholds, which are wider in many states — joint filers will see state tax overstated.
- **State deductions are simplified.** Each state's single-filer standard deduction and personal exemption are applied, with their income phase-outs measured against federal AGI. Not modeled: exemption *credits*, state charitable *credits* (Vermont, Wisconsin, Utah, Arizona), the deduction for federal income tax paid (Alabama, Missouri, Oregon), and benefit recapture (Connecticut, New York, Arkansas). In `itemized` mode the other itemized deductions entered are assumed to carry to the state return. The gift reaches the state return after the federal AGI ceiling and the 2026 floor, even in states that do not follow them.
- **State income tax only.** City and county income taxes are excluded — NYC and Yonkers, Maryland counties, Ohio municipalities, Indiana counties, Pennsylvania local EIT.
- **Tax years 2025 and 2026**: federal 2025 per IRS Rev. Proc. 2024-40 with OBBBA's higher standard deductions, federal 2026 per Rev. Proc. 2025-32. State figures per each state's own published schedules for that year; each file's `source` and `notes` say where they come from.
- **OBBBA's 2026 charitable provisions are only partly modeled.** The new 0.5%-of-AGI floor on itemized gifts applies in Quick Estimate from 2026 (not in 2025, and not in the detailed flow). The 35% cap on itemized deduction value for top-bracket filers is not modeled, and both would reduce the savings shown. Nor is the new deduction for non-itemizers (up to $1,000 single, $2,000 joint, from 2026), which would *raise* the savings on a gift too small to itemize.
- **Khums rulings vary by school and marja'.** The tool computes the common 1/5 of annual surplus. It does not rule on whether a given 501(c)(3) is a valid recipient of sahm al-imam or sahm al-sada — that is a question for your marja', and under many rulings a US charity is *not* a valid recipient of the imam's share.

Confirm anything consequential with a qualified CPA.

## Keeping rates current

`npm run update:rates` pulls the latest federal and state figures from the [API Ninjas Income Tax API](https://api-ninjas.com/api/incometax) (`GET /v2/incometax`) into `data/`. It writes only when something changed, runs the test suite, and restores the old files if the tests fail. It updates inflation-indexed figures only: federal ordinary brackets and standard deductions, and each state's brackets, flat rate and single-filer standard deduction. Statutory rules (charitable floor and cap, NIIT, credits, state charity flags) are never overwritten.

- **Key:** set `API_NINJAS_KEY` (see `.env.example`). Without it, or when the API is rate-limited, the script falls back to the old key-less source (`TAX_DATA_SOURCE_URL`, federal only), and otherwise keeps the committed files. A free plan returns no states; federal still updates and local states are kept.
- **Guards:** a bracket or deduction that moves more than 15% year over year, a malformed table, or an implausible headline figure is rejected. Rate changes are flagged for review in the PR.
- **Weekly PR:** `.github/workflows/update-tax-rates.yml` runs on Mondays (and on demand) with the `API_NINJAS_KEY` repository secret and opens a pull request when rates change.
- **`/api/tax-rates`:** a server route that returns the merged rates with `source: "api-ninjas" | "local-json"`, cached for 24 hours. The calculator still reads the bundled JSON directly.
