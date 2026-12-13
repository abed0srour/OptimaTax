/**
 * Maps the API Ninjas `GET /v2/incometax` payload onto OptimaTax's JSON files.
 *
 * Plain `.mjs` with JSDoc types so the CI script (`scripts/update-tax-rates.mjs`),
 * the Next.js route and Vitest can all import it with no build step.
 *
 * What the API can update (and only this):
 *   federal  ordinary_income_tax.<status>.{standard_deduction, brackets}
 *   states   brackets + standard_deduction (single) of states we already have,
 *            and the rate of flat-tax states
 *
 * What it never touches: capital gains, NIIT, Additional Medicare, the
 * charitable-deduction rules (0.5% floor, 35% cap, AGI limits), per-state
 * charity flags and notes, personal exemptions, phase-outs. The API does not
 * provide them, so overwriting would only lose data. Those stay a human edit.
 *
 * Nothing here reads the environment or the disk: the key and the files are
 * the caller's business, which keeps every function directly testable.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export const API_URL = "https://api.api-ninjas.com/v2/incometax";

/** API filing-status key -> OptimaTax's. `married` is married filing jointly. */
export const FEDERAL_STATUS_MAP = {
  single: "single",
  married: "married_joint",
  married_separate: "married_separate",
  head_of_household: "head_of_household",
};

/** `standard_deduction` uses `couple` where brackets use `married`. */
export const DEDUCTION_KEY_MAP = {
  single: "single",
  couple: "married_joint",
  married_separate: "married_separate",
  head_of_household: "head_of_household",
};

export const STATUSES = ["single", "married_joint", "head_of_household", "married_separate"];

/** A year-over-year move bigger than this is a bad source, not inflation. */
export const MAX_DRIFT = 0.15;

/** The API refused us for volume or plan reasons; the caller should fall back. */
export class RateLimitError extends Error {}

const isNum = (n) => typeof n === "number" && Number.isFinite(n);
const isObj = (o) => typeof o === "object" && o !== null && !Array.isArray(o);

// ------------------------------------------------------------------- fetch

/**
 * One call returns federal plus all states (on a paid plan). The key goes in a
 * header and is never logged or put in an error message.
 *
 * @param {{ apiKey: string, year: number, regions?: string, fetchImpl?: typeof fetch, init?: object }} options
 */
export async function fetchApiNinjas({ apiKey, year, regions, fetchImpl = fetch, init = {} }) {
  if (!apiKey) throw new Error("API_NINJAS_KEY is not set.");
  const url = new URL(API_URL);
  url.searchParams.set("country", "US");
  url.searchParams.set("year", String(year));
  if (regions) url.searchParams.set("regions", regions);

  const res = await fetchImpl(url, {
    ...init,
    headers: { "X-Api-Key": apiKey, accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 429) throw new RateLimitError("API Ninjas rate limit reached (429).");
  if (res.status === 401 || res.status === 403) {
    throw new RateLimitError(`API Ninjas refused the key or plan (${res.status}).`);
  }
  if (!res.ok) throw new Error(`API Ninjas responded ${res.status}.`);
  return res.json();
}

// ----------------------------------------------------------------- mapping

/** `"Infinity"`, `Infinity` and `null` are all "no ceiling"; our files use `null`. */
function normalizeMax(value) {
  if (value === null || value === undefined) return null;
  if (value === "Infinity" || value === Infinity) return null;
  const n = typeof value === "string" ? Number(value) : value;
  return isNum(n) ? n : undefined;
}

/**
 * Rebuilds a bracket table in our convention. Only each bracket's `max` is
 * trusted from the API; `min` is derived as the previous max + 1 (the way the
 * IRS prints them), so it does not matter whether the API's own `min` repeats
 * the previous max or steps one past it.
 *
 * @returns {{ brackets: {rate:number,min:number,max:number|null}[], errors: string[] }}
 */
export function mapBrackets(raw, where) {
  const errors = [];
  if (raw === undefined || raw === null) return { brackets: [], errors };
  if (!Array.isArray(raw)) return { brackets: [], errors: [`${where}: brackets must be an array`] };

  let floor = 0;
  const brackets = raw.map((bracket, index) => {
    const max = normalizeMax(bracket?.max);
    if (!isNum(bracket?.rate)) errors.push(`${where}[${index}]: rate must be a decimal number`);
    if (max === undefined) errors.push(`${where}[${index}]: max must be a number, "Infinity" or null`);
    const mapped = { rate: bracket?.rate, min: floor, max: max ?? null };
    floor = isNum(max) ? max + 1 : Number.POSITIVE_INFINITY;
    return mapped;
  });
  return { brackets, errors };
}

/**
 * @param {unknown} payload the parsed `/v2/incometax` response
 * @param {{ year: number }} options
 * @returns {{ ok: true, data: MappedRates } | { ok: false, errors: string[] }}
 *
 * @typedef {{ standard_deduction: number, brackets: object[] }} MappedStatus
 * @typedef {{ brackets: object[], standard_deduction?: number, personal_exemption?: object, additional_tax?: object }} MappedState
 * @typedef {{ year: number, federal: Record<string, MappedStatus>, states?: Record<string, MappedState> }} MappedRates
 */
export function mapApiNinjasResponse(payload, { year }) {
  const errors = [];
  if (!isObj(payload)) return { ok: false, errors: ["response is not an object"] };
  if (payload.year !== undefined && Number(payload.year) !== year) {
    errors.push(`response is for ${payload.year}, expected ${year}`);
  }

  const federalRaw = payload.federal;
  if (!isObj(federalRaw)) return { ok: false, errors: [...errors, "response has no federal section"] };

  /** @type {Record<string, MappedStatus>} */
  const federal = {};
  const deductions = isObj(federalRaw.standard_deduction) ? federalRaw.standard_deduction : {};

  for (const [apiKey, status] of Object.entries(FEDERAL_STATUS_MAP)) {
    const source = federalRaw[apiKey];
    const brackets = isObj(source) ? source.brackets : source?.brackets;
    const mapped = mapBrackets(brackets, `federal.${apiKey}`);
    errors.push(...mapped.errors);
    const deductionKey = Object.keys(DEDUCTION_KEY_MAP).find((k) => DEDUCTION_KEY_MAP[k] === status);
    federal[status] = { standard_deduction: deductions[deductionKey], brackets: mapped.brackets };
  }

  /** @type {Record<string, MappedState> | undefined} */
  let states;
  // Free plans omit `states` entirely; that is normal, not an error.
  if (isObj(payload.states)) {
    states = {};
    for (const [code, entry] of Object.entries(payload.states)) {
      if (!isObj(entry)) continue;
      const mapped = mapBrackets(entry.brackets, `states.${code}`);
      errors.push(...mapped.errors);
      const single = entry.standard_deduction?.single;
      states[code.toUpperCase()] = {
        brackets: mapped.brackets,
        standard_deduction: isNum(single) ? single : undefined,
        personal_exemption: entry.personal_exemption,
        additional_tax: entry.additional_tax,
      };
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, data: { year, federal, states } };
}

// -------------------------------------------------------------- validation

/**
 * Structural check of a bracket table in our convention. Shared with the
 * legacy key-less source (`legacy-source.mjs`).
 */
export function validateBrackets(brackets, where, { allowEmpty = false } = {}) {
  const errors = [];
  if (!Array.isArray(brackets) || brackets.length === 0) {
    return allowEmpty && Array.isArray(brackets) ? [] : [`${where}: brackets must be a non-empty array`];
  }
  brackets.forEach((b, i) => {
    const at = `${where}[${i}]`;
    if (!isNum(b?.rate) || b.rate < 0 || b.rate > 1) errors.push(`${at}: bad rate`);
    if (!isNum(b?.min) || b.min < 0) errors.push(`${at}: bad min`);
    if (b?.max !== null && !isNum(b?.max)) errors.push(`${at}: max must be a number or null`);
    if (i === 0 && b?.min !== 0) errors.push(`${at}: first bracket must start at 0`);
    if (i > 0) {
      const prev = brackets[i - 1];
      if (!(b.rate > prev.rate)) errors.push(`${at}: rates must strictly increase`);
      if (prev.max === null || b.min !== prev.max + 1) {
        errors.push(`${at}: min must be previous max + 1 (IRS table convention)`);
      }
    }
    if (isNum(b?.max) && isNum(b?.min) && b.max <= b.min) errors.push(`${at}: max <= min`);
    if (b?.max === null && i !== brackets.length - 1) errors.push(`${at}: only the last bracket is open-ended`);
  });
  if (brackets.at(-1)?.max !== null) errors.push(`${where}: last bracket must be open-ended`);
  return errors;
}

/**
 * Federal tables must be complete and plausible. States are validated one by
 * one at apply time, so one odd state cannot block the federal update.
 *
 * Known-value check: the headline figures cannot leave sane absolute ranges,
 * whatever the year-over-year drift says (units, wrong country, wrong plan).
 *
 * @param {MappedRates} mapped
 */
export function validateMapped(mapped) {
  const errors = [];
  for (const status of STATUSES) {
    const entry = mapped.federal[status];
    errors.push(...validateBrackets(entry.brackets, `federal.${status}`));
    if (!isNum(entry.standard_deduction) || entry.standard_deduction < 5_000 || entry.standard_deduction > 80_000) {
      errors.push(`federal.${status}.standard_deduction outside the plausible range`);
    }
    const top = entry.brackets.at(-1)?.rate;
    if (isNum(top) && (top < 0.3 || top > 0.6)) errors.push(`federal.${status}: top rate ${top} is implausible`);
  }
  return errors;
}

// ------------------------------------------------------------------- apply

const drifted = (a, b) => a > 0 && Math.abs(b - a) / a > MAX_DRIFT;

/**
 * Year-over-year guard on the federal table, against the committed file.
 * @returns {string[]}
 */
export function checkFederalDrift(current, mapped) {
  const errors = [];
  for (const status of STATUSES) {
    const a = current.ordinary_income_tax.filing_statuses[status];
    const b = mapped.federal[status];
    if (drifted(a.standard_deduction, b.standard_deduction)) {
      errors.push(`${status} standard deduction moved ${a.standard_deduction} -> ${b.standard_deduction} (>${MAX_DRIFT * 100}%)`);
    }
    if (a.brackets.length === b.brackets.length) {
      a.brackets.forEach((x, i) => {
        if (x.max !== null && drifted(x.max, b.brackets[i].max)) {
          errors.push(`${status} bracket ${i + 1} moved ${x.max} -> ${b.brackets[i].max} (>${MAX_DRIFT * 100}%)`);
        }
      });
    }
  }
  return errors;
}

/**
 * Merges mapped rates into copies of the committed files. Federal problems are
 * fatal. State problems skip only that state and are reported, so a free-plan
 * response (no states) or one odd state never wipes or blocks anything.
 *
 * @returns {{ federal: object, states: object, warnings: string[], errors: string[] }}
 */
export function applyToCurrent({ federal: currentFederal, states: currentStates }, mapped, { force = false } = {}) {
  const warnings = [];
  const errors = force ? [] : checkFederalDrift(currentFederal, mapped);
  const federal = structuredClone(currentFederal);
  const states = structuredClone(currentStates);
  if (errors.length) return { federal, states, warnings, errors };

  for (const status of STATUSES) {
    const target = federal.ordinary_income_tax.filing_statuses[status];
    const from = mapped.federal[status];
    const oldRates = target.brackets.map((b) => b.rate);
    target.standard_deduction = from.standard_deduction;
    target.brackets = from.brackets.map(({ rate, min, max }) => ({ rate, min, max }));
    if (!isDeepStrictEqual(oldRates, target.brackets.map((b) => b.rate))) {
      warnings.push(`Federal ${status}: bracket RATES changed (${oldRates.join(", ")} -> ${target.brackets.map((b) => b.rate).join(", ")}). Rates are statutory; confirm this is new legislation.`);
    }
  }

  if (!mapped.states) {
    warnings.push("The response had no `states` (free plan?). Federal updated; local state data kept as is.");
    return { federal, states, warnings, errors };
  }

  const surtaxStates = [];
  for (const [code, entry] of Object.entries(states.states)) {
    const api = mapped.states[code];
    if (!api) {
      warnings.push(`${code}: missing from the response; kept local data.`);
      continue;
    }
    if (api.additional_tax) surtaxStates.push(code);

    if (entry.tax_type === "none") {
      if (api.brackets.length > 0) warnings.push(`${code}: we record no income tax but the API lists brackets; kept local data.`);
      continue;
    }

    const problems = validateBrackets(api.brackets, `${code}`, { allowEmpty: true });
    if (problems.length || api.brackets.length === 0) {
      warnings.push(`${code}: ${problems[0] ?? "API returned no brackets"}; kept local data.`);
      continue;
    }

    if (entry.tax_type === "flat") {
      if (api.brackets.length !== 1) {
        warnings.push(`${code}: we record a flat tax but the API lists ${api.brackets.length} brackets; kept local data.`);
        continue;
      }
      if (api.brackets[0].rate !== entry.rate) warnings.push(`${code}: flat rate ${entry.rate} -> ${api.brackets[0].rate}.`);
      entry.rate = api.brackets[0].rate;
    } else {
      const same = entry.brackets.length === api.brackets.length;
      const bad = same && entry.brackets.some((x, i) => x.max !== null && drifted(x.max, api.brackets[i].max));
      if (!force && bad) {
        warnings.push(`${code}: a bracket moved more than ${MAX_DRIFT * 100}%; kept local data.`);
        continue;
      }
      entry.brackets = api.brackets.map(({ rate, min, max }) => ({ rate, min, max }));
    }

    if (isNum(api.standard_deduction)) {
      if (!force && drifted(entry.standard_deduction, api.standard_deduction)) {
        warnings.push(`${code}: standard deduction ${entry.standard_deduction} -> ${api.standard_deduction} is a >${MAX_DRIFT * 100}% move; kept local value.`);
      } else {
        entry.standard_deduction = api.standard_deduction;
      }
    }
  }
  if (surtaxStates.length) {
    warnings.push(`Not applied (no field for it in our data): additional tax in ${surtaxStates.join(", ")}.`);
  }
  return { federal, states, warnings, errors };
}

// ----------------------------------------------------------- diff and hash

/** Key-sorted JSON, so equal data always hashes equal. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isObj(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Short fingerprint of the figures this sync owns, for "did anything change". */
export function hashRates({ federal, states }) {
  const owned = {
    federal: Object.fromEntries(STATUSES.map((s) => [s, federal.ordinary_income_tax.filing_statuses[s]])),
    states: Object.fromEntries(
      Object.entries(states.states).map(([code, e]) => [code, [e.tax_type, e.rate, e.brackets, e.standard_deduction]]),
    ),
  };
  return createHash("sha256").update(stableStringify(owned)).digest("hex").slice(0, 12);
}

/** 2-space JSON, but one line per bracket so diffs stay readable. */
export function serialize(data) {
  return (
    JSON.stringify(data, null, 2).replace(
      /\{\s*"rate": ([\d.]+),\s*"min": (\d+),\s*"max": (\d+|null)\s*\}/g,
      '{ "rate": $1, "min": $2, "max": $3 }',
    ) + "\n"
  );
}
