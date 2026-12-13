#!/usr/bin/env node
/**
 * Keeps data/federal_tax_<year>.json and data/state_tax_<year>.json current
 * from the API Ninjas Income Tax API (GET /v2/incometax).
 *
 *   node scripts/update-tax-rates.mjs                 strict (CI): fail loudly
 *   node scripts/update-tax-rates.mjs --soft          build: never fail, keep committed data
 *   node scripts/update-tax-rates.mjs --dry-run       validate and report, write nothing
 *   node scripts/update-tax-rates.mjs --file x.json   read an API response from disk
 *   node scripts/update-tax-rates.mjs --year 2026     default: newest committed year
 *   node scripts/update-tax-rates.mjs --force         skip the drift guards
 *   node scripts/update-tax-rates.mjs --no-tests      skip the Vitest run after a change
 *
 * Source order:
 *   1. API Ninjas, when API_NINJAS_KEY is set.
 *   2. The old key-less public JSON ($TAX_DATA_SOURCE_URL, federal only), when
 *      the key is missing, rate-limited or the API is down.
 *   3. Nothing: the committed files stay, which is always safe.
 *
 * Build-time / CI only; the key never reaches the browser. After a change it
 * runs the test suite and restores the old files if that fails. A summary for
 * the PR body goes to .rate-sync-report.md (never committed).
 *
 * Only inflation-indexed figures are written. See lib/tax-rates/sync-from-api-ninjas.mjs
 * for exactly which, and which statutory figures are deliberately left alone.
 */
import { spawnSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RateLimitError,
  applyToCurrent,
  fetchApiNinjas,
  hashRates,
  mapApiNinjasResponse,
  serialize,
  validateMapped,
} from "../lib/tax-rates/sync-from-api-ninjas.mjs";
import {
  checkLegacyAgainstCurrent,
  fetchLegacySource,
  mergeLegacy,
  validateLegacySource,
} from "../lib/tax-rates/legacy-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "data");
const REPORT = path.join(ROOT, ".rate-sync-report.md");
const federalFile = (year) => path.join(DATA_DIR, `federal_tax_${year}.json`);
const stateFile = (year) => path.join(DATA_DIR, `state_tax_${year}.json`);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const SOFT = flag("--soft");
const DRY = flag("--dry-run");
const FORCE = flag("--force");
const NO_TESTS = flag("--no-tests");

class SkipError extends Error {}

async function committedYears() {
  return (await readdir(DATA_DIR))
    .map((name) => /^federal_tax_(\d{4})\.json$/.exec(name)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);
}

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
const today = () => new Date().toISOString().slice(0, 10);

/** Runs the API path; returns the files to write, or throws. */
async function fromApi(payload, year, current) {
  const mapped = mapApiNinjasResponse(payload, { year });
  if (!mapped.ok) throw new Error(`API response failed mapping:\n  - ${mapped.errors.join("\n  - ")}`);
  const invalid = validateMapped(mapped.data);
  if (invalid.length) throw new Error(`API response failed validation:\n  - ${invalid.join("\n  - ")}`);
  const result = applyToCurrent(current, mapped.data, { force: FORCE });
  if (result.errors.length) throw new Error(`API response failed sanity checks:\n  - ${result.errors.join("\n  - ")}`);
  return { ...result, source: "API Ninjas /v2/incometax" };
}

/** The old key-less document: federal only, states untouched. */
async function fromLegacy(year, current) {
  const url = process.env.TAX_DATA_SOURCE_URL;
  if (!url) throw new SkipError("No source available (no API key, no TAX_DATA_SOURCE_URL); keeping committed data.");
  const src = await fetchLegacySource(url);
  const errors = validateLegacySource(src);
  if (errors.length) throw new Error(`Legacy source failed validation:\n  - ${errors.join("\n  - ")}`);
  if (src.tax_year !== year) throw new SkipError(`Legacy source is for ${src.tax_year}, not ${year}; keeping committed data.`);
  if (!FORCE) {
    const guard = checkLegacyAgainstCurrent(current.federal, src);
    if (guard.length) throw new Error(`Legacy source failed sanity checks:\n  - ${guard.join("\n  - ")}`);
  }
  return {
    federal: mergeLegacy(current.federal, src),
    states: structuredClone(current.states),
    warnings: ["Used the key-less fallback source: federal only, states untouched."],
    source: src.source,
  };
}

async function main() {
  const years = await committedYears();
  const year = Number(option("--year") ?? years.at(-1));
  if (!years.includes(year)) {
    throw new SkipError(`No data/federal_tax_${year}.json on file; add the year by hand first.`);
  }
  const current = { federal: await readJson(federalFile(year)), states: await readJson(stateFile(year)) };

  let outcome;
  const file = option("--file");
  if (file) {
    outcome = await fromApi(await readJson(path.resolve(file)), year, current);
  } else if (process.env.API_NINJAS_KEY) {
    try {
      outcome = await fromApi(
        await fetchApiNinjas({ apiKey: process.env.API_NINJAS_KEY, year }),
        year,
        current,
      );
    } catch (error) {
      // Rate limits and outages fall back; a response that fails validation does not.
      const unavailable = error instanceof RateLimitError || error.name === "TimeoutError" || error.name === "TypeError" || /responded \d+/.test(error.message);
      if (!unavailable) throw error;
      console.warn(`update-tax-rates: API Ninjas unavailable (${error.message}); trying the key-less fallback.`);
      outcome = await fromLegacy(year, current);
    }
  } else {
    console.log("API_NINJAS_KEY is not set; trying the key-less fallback.");
    outcome = await fromLegacy(year, current);
  }

  const { federal, states, warnings, source } = outcome;
  const federalChanged = !isDeepStrictEqual(current.federal, federal);
  const statesChanged = !isDeepStrictEqual(current.states, states);
  if (!federalChanged && !statesChanged) {
    console.log(`data for ${year} already current.`);
    warnings.forEach((w) => console.log(`  note: ${w}`));
    return;
  }

  // The footer's "rates last updated" reads this, so any change stamps it.
  federal.last_updated = today();
  const before = hashRates(current);
  const after = hashRates({ federal, states });

  const lines = [
    `**Source:** ${source}`,
    `**Tax year:** ${year}`,
    `**Changed:** ${[federalChanged && "federal", statesChanged && "states"].filter(Boolean).join(" and ")} (fingerprint \`${before}\` -> \`${after}\`)`,
    ...(warnings.length ? ["", "**Review these:**", ...warnings.map((w) => `- ${w}`)] : []),
  ];
  console.log(lines.join("\n"));

  if (DRY) {
    console.log("[dry-run] nothing written.");
    return;
  }

  const backup = { federal: await readFile(federalFile(year), "utf8"), states: await readFile(stateFile(year), "utf8") };
  await writeFile(federalFile(year), serialize(federal), "utf8");
  if (statesChanged) await writeFile(stateFile(year), serialize(states), "utf8");

  if (!NO_TESTS) {
    const run = spawnSync("npx", ["vitest", "run"], { cwd: ROOT, stdio: "inherit", shell: true });
    if (run.status !== 0) {
      await writeFile(federalFile(year), backup.federal, "utf8");
      await writeFile(stateFile(year), backup.states, "utf8");
      throw new Error("The test suite failed with the new rates; the old files were restored.");
    }
  }
  await writeFile(REPORT, lines.join("\n") + "\n", "utf8");
  console.log(`Updated data/federal_tax_${year}.json${statesChanged ? ` and data/state_tax_${year}.json` : ""}.`);
}

main().catch((error) => {
  if (error instanceof SkipError) {
    console.log(error.message);
    return;
  }
  console.error(`update-tax-rates: ${error.message}`);
  if (SOFT) {
    console.error("update-tax-rates: --soft, keeping committed data.");
    return;
  }
  process.exitCode = 1;
});
