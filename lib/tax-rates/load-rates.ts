import { DEFAULT_TAX_YEAR, getBundledRates } from "@/lib/taxData";
import type { FederalTaxData, StateTaxData, TaxYear } from "@/lib/types";
import {
  applyToCurrent,
  fetchApiNinjas,
  mapApiNinjasResponse,
  validateMapped,
} from "./sync-from-api-ninjas.mjs";

export interface RatesPayload {
  rates: { federal: FederalTaxData; states: StateTaxData };
  source: "api-ninjas" | "local-json";
  updatedAt: string;
}

/**
 * Fresh rates when API Ninjas answers with something that passes every check,
 * the bundled JSON otherwise. Never throws: a missing key, a rate limit, an
 * outage or a malformed answer all end in the same working calculator.
 *
 * Server-side only. The key is passed in by the route and never appears in the
 * result or in any log line.
 */
export async function loadRates({
  apiKey,
  year = DEFAULT_TAX_YEAR,
  fetchImpl,
  init,
}: {
  apiKey: string | undefined;
  year?: TaxYear;
  fetchImpl?: typeof fetch;
  init?: object;
}): Promise<RatesPayload> {
  const bundled = getBundledRates(year);
  const local: RatesPayload = {
    rates: bundled,
    source: "local-json",
    updatedAt: bundled.federal.last_updated,
  };
  if (!apiKey) return local;

  try {
    const payload = await fetchApiNinjas({ apiKey, year, fetchImpl, init });
    const mapped = mapApiNinjasResponse(payload, { year });
    if (!mapped.ok || validateMapped(mapped.data).length > 0) return local;

    const merged = applyToCurrent(bundled, mapped.data);
    if (merged.errors.length > 0) return local;

    return {
      rates: {
        federal: merged.federal as FederalTaxData,
        states: merged.states as StateTaxData,
      },
      source: "api-ninjas",
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return local;
  }
}
