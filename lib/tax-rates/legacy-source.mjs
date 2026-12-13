/**
 * The old key-less source: a public JSON document shaped like a partial
 * data/federal_tax_<year>.json (`$TAX_DATA_SOURCE_URL`). Kept as the fallback
 * for when `API_NINJAS_KEY` is missing or API Ninjas is rate-limited or down.
 * Federal only; it carries no state data.
 *
 * Only these keys are read: tax_year, source,
 *   ordinary_income_tax.filing_statuses.<status>.{standard_deduction, brackets}
 *   long_term_capital_gains_and_qualified_dividends.filing_statuses.<status>.brackets
 *   self_employment_tax.social_security_wage_base   (optional)
 */
import { STATUSES, checkFederalDrift, validateBrackets } from "./sync-from-api-ninjas.mjs";

const isNum = (n) => typeof n === "number" && Number.isFinite(n);

export async function fetchLegacySource(url, fetchImpl = fetch) {
  if (!/^https:\/\//.test(url)) throw new Error("TAX_DATA_SOURCE_URL must be https.");
  const res = await fetchImpl(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Legacy source responded ${res.status} ${res.statusText}.`);
  return res.json();
}

export function validateLegacySource(src) {
  const errors = [];
  if (!Number.isInteger(src?.tax_year) || src.tax_year < 2020 || src.tax_year > 2100) {
    errors.push("tax_year must be a plausible integer year");
  }
  if (typeof src?.source !== "string" || src.source.trim() === "") {
    errors.push("source must name the Revenue Procedure it came from");
  }
  for (const status of STATUSES) {
    const ord = src?.ordinary_income_tax?.filing_statuses?.[status];
    if (!ord) {
      errors.push(`ordinary_income_tax.${status} missing`);
    } else {
      if (!isNum(ord.standard_deduction) || ord.standard_deduction <= 0) {
        errors.push(`ordinary_income_tax.${status}.standard_deduction invalid`);
      }
      errors.push(...validateBrackets(ord.brackets, `ordinary.${status}`));
    }
    const cg = src?.long_term_capital_gains_and_qualified_dividends?.filing_statuses?.[status];
    if (!cg) errors.push(`long_term_capital_gains.${status} missing`);
    else errors.push(...validateBrackets(cg.brackets, `capital_gains.${status}`));
  }
  const base = src?.self_employment_tax?.social_security_wage_base;
  if (base !== undefined && (!isNum(base) || base <= 0)) {
    errors.push("self_employment_tax.social_security_wage_base invalid");
  }
  return errors;
}

/** Same year-over-year guard as the API path, plus "not older than committed". */
export function checkLegacyAgainstCurrent(current, src) {
  if (src.tax_year < current.tax_year) {
    return [`source is for ${src.tax_year}, older than the committed ${current.tax_year}`];
  }
  const mapped = {
    federal: Object.fromEntries(
      STATUSES.map((s) => [s, src.ordinary_income_tax.filing_statuses[s]]),
    ),
  };
  return checkFederalDrift(current, mapped);
}

export function mergeLegacy(current, src) {
  const next = structuredClone(current);
  next.tax_year = src.tax_year;
  next.source = src.source;
  for (const status of STATUSES) {
    const target = next.ordinary_income_tax.filing_statuses[status];
    const from = src.ordinary_income_tax.filing_statuses[status];
    target.standard_deduction = from.standard_deduction;
    target.brackets = from.brackets.map(({ rate, min, max }) => ({ rate, min, max }));
    next.long_term_capital_gains_and_qualified_dividends.filing_statuses[status].brackets =
      src.long_term_capital_gains_and_qualified_dividends.filing_statuses[status].brackets.map(
        ({ rate, min, max }) => ({ rate, min, max }),
      );
  }
  const base = src.self_employment_tax?.social_security_wage_base;
  if (base !== undefined) next.self_employment_tax.social_security_wage_base = base;
  return next;
}
