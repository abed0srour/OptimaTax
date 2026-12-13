import { afterEach, describe, expect, it, vi } from "vitest";
import federalJson from "@/data/federal_tax_2026.json";
import stateJson from "@/data/state_tax_2026.json";
import { loadRates } from "./load-rates";
import {
  applyToCurrent,
  fetchApiNinjas,
  hashRates,
  mapApiNinjasResponse,
  RateLimitError,
  validateMapped,
} from "./sync-from-api-ninjas.mjs";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const federal = federalJson as unknown as Json;
const states = stateJson as unknown as Json;
const clone = <T,>(v: T): T => structuredClone(v);
const current = () => ({ federal: clone(federal), states: clone(states) });

/** Our own data, written the way API Ninjas serves it (min repeats the previous max). */
function apiPayload({ withStates = true }: { withStates?: boolean } = {}) {
  const toApi = (brackets: { rate: number; max: number | null }[]) => {
    let min = 0;
    return brackets.map((b) => {
      const out = { rate: b.rate, min, max: b.max === null ? "Infinity" : b.max };
      min = b.max ?? 0;
      return out;
    });
  };
  const fs = federal.ordinary_income_tax.filing_statuses;
  const payload: Json = {
    federal: {
      single: { brackets: toApi(fs.single.brackets) },
      married: { brackets: toApi(fs.married_joint.brackets) },
      married_separate: { brackets: toApi(fs.married_separate.brackets) },
      head_of_household: { brackets: toApi(fs.head_of_household.brackets) },
      standard_deduction: {
        single: fs.single.standard_deduction,
        couple: fs.married_joint.standard_deduction,
        married_separate: fs.married_separate.standard_deduction,
        head_of_household: fs.head_of_household.standard_deduction,
      },
    },
  };
  if (withStates) {
    payload.states = Object.fromEntries(
      Object.entries(states.states as Json).map(([code, s]) => [
        code,
        {
          brackets:
            s.tax_type === "graduated"
              ? toApi(s.brackets)
              : s.tax_type === "flat"
                ? [{ rate: s.rate, min: 0, max: "Infinity" }]
                : [],
          standard_deduction: { single: s.standard_deduction, couple: s.standard_deduction },
          personal_exemption: { single: 0, couple: 0, dependent: 0, type: "none" },
        },
      ]),
    );
  }
  return payload;
}

/** The JSDoc types are strict on purpose; the tests poke at the data loosely. */
const apply = (cur: { federal: Json; states: Json }, mapped: Json, options?: { force?: boolean }) =>
  applyToCurrent(cur as never, mapped as never, options) as unknown as { federal: Json; states: Json; warnings: string[]; errors: string[] };

const mapOk = (payload: unknown): Json => {
  const mapped = mapApiNinjasResponse(payload, { year: 2026 });
  if (!mapped.ok) throw new Error(mapped.errors.join("; "));
  return mapped.data as Json;
};

describe("mapping an API Ninjas response", () => {
  it("turns \"Infinity\", Infinity and null tops into our null, and rebuilds min as previous max + 1", () => {
    const payload = apiPayload();
    payload.federal.single.brackets.at(-1).max = Infinity;
    payload.federal.married.brackets.at(-1).max = null;
    const data = mapOk(payload);

    expect(data.federal.single.brackets.at(-1).max).toBeNull();
    expect(data.federal.married_joint.brackets.at(-1).max).toBeNull();
    // 2026 single: 10% to 12,400, so the 12% bracket starts at 12,401.
    expect(data.federal.single.brackets[0]).toEqual({ rate: 0.1, min: 0, max: 12_400 });
    expect(data.federal.single.brackets[1].min).toBe(12_401);
  });

  it("maps married -> married_joint and couple -> married_joint", () => {
    const payload = apiPayload();
    payload.federal.standard_deduction.couple = 32_000;
    const data = mapOk(payload);

    expect(data.federal.married_joint.standard_deduction).toBe(32_000);
    expect(data.federal.married_joint.brackets).toHaveLength(
      payload.federal.married.brackets.length,
    );
    expect(Object.keys(data.federal).sort()).toEqual(
      ["head_of_household", "married_joint", "married_separate", "single"],
    );
  });

  it("keeps no-tax states as empty bracket lists", () => {
    const data = mapOk(apiPayload());
    expect(data.states.TX.brackets).toEqual([]);
    expect(data.states.CA.brackets.length).toBeGreaterThan(1);
  });

  it("accepts a free-tier response with no `states`", () => {
    const data = mapOk(apiPayload({ withStates: false }));
    expect(data.states).toBeUndefined();
    expect(validateMapped(data as never)).toEqual([]);
  });

  it("rejects a response without a federal section, a wrong year, or bad brackets", () => {
    expect(mapApiNinjasResponse({ states: {} }, { year: 2026 }).ok).toBe(false);
    expect(mapApiNinjasResponse({ ...apiPayload(), year: 2025 }, { year: 2026 }).ok).toBe(false);
    const bad = apiPayload();
    bad.federal.single.brackets[0].rate = "ten percent";
    expect(mapApiNinjasResponse(bad, { year: 2026 }).ok).toBe(false);
  });

  it("round-trips our own data with no change", () => {
    const merged = apply(current(), mapOk(apiPayload()));
    expect(merged.errors).toEqual([]);
    expect(merged.federal).toEqual(federal);
    expect(merged.states).toEqual(states);
    expect(hashRates(merged as never)).toBe(hashRates(current() as never));
  });
});

describe("applying rates to the committed files", () => {
  it("updates federal and keeps every local state when `states` is missing", () => {
    const payload = apiPayload({ withStates: false });
    payload.federal.standard_deduction.single = 16_500;
    const merged = apply(current(), mapOk(payload));

    expect(merged.errors).toEqual([]);
    expect(merged.federal.ordinary_income_tax.filing_statuses.single.standard_deduction).toBe(16_500);
    expect(merged.states).toEqual(states);
    expect(merged.warnings.join(" ")).toMatch(/no `states`/);
  });

  it("never touches statutory figures the API does not provide", () => {
    const payload = apiPayload();
    payload.federal.standard_deduction.single = 16_500;
    const merged = apply(current(), mapOk(payload));

    expect(merged.federal.charitable_deduction_limits).toEqual(federal.charitable_deduction_limits);
    expect(merged.federal.net_investment_income_tax).toEqual(federal.net_investment_income_tax);
    expect(merged.federal.long_term_capital_gains_and_qualified_dividends).toEqual(
      federal.long_term_capital_gains_and_qualified_dividends,
    );
    expect(merged.states.states.CA.charitable_deduction).toBe(states.states.CA.charitable_deduction);
  });

  it("applies a changed state rate and flat rate", () => {
    const payload = apiPayload();
    payload.states.CA.brackets[0].rate = 0.011;
    payload.states.AZ.brackets[0].rate = 0.026;
    const merged = apply(current(), mapOk(payload));

    expect(merged.states.states.CA.brackets[0].rate).toBe(0.011);
    expect(merged.states.states.AZ.rate).toBe(0.026);
    expect(hashRates(merged as never)).not.toBe(hashRates(current() as never));
  });

  it("rejects a federal figure that drifts more than 15%", () => {
    const payload = apiPayload();
    payload.federal.standard_deduction.single = federal.ordinary_income_tax.filing_statuses.single.standard_deduction * 2;
    expect(apply(current(), mapOk(payload)).errors.join(" ")).toMatch(/standard deduction moved/);
  });

  it("skips one bad state instead of failing, keeping its local data", () => {
    const payload = apiPayload();
    payload.states.CA.brackets = []; // would wipe California if applied
    payload.states.NY.brackets[1].max = 1; // breaks the table
    const merged = apply(current(), mapOk(payload));

    expect(merged.errors).toEqual([]);
    expect(merged.states.states.CA).toEqual(states.states.CA);
    expect(merged.states.states.NY).toEqual(states.states.NY);
  });
});

describe("fetching", () => {
  it("sends the key as a header, never in the URL", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: 1 })));
    await fetchApiNinjas({ apiKey: "secret-key", year: 2026, fetchImpl: fetchImpl as unknown as typeof fetch });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://api.api-ninjas.com/v2/incometax?country=US&year=2026");
    expect((init.headers as Record<string, string>)["X-Api-Key"]).toBe("secret-key");
    expect(String(url)).not.toContain("secret-key");
  });

  it("reports a 429 as a rate limit", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 429 }));
    await expect(
      fetchApiNinjas({ apiKey: "k", year: 2026, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(RateLimitError);
  });
});

describe("loadRates fallback", () => {
  const ok = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;

  it("uses the bundled JSON when there is no key", async () => {
    const result = await loadRates({ apiKey: undefined });
    expect(result.source).toBe("local-json");
    expect(result.rates.federal).toEqual(federal);
    expect(result.updatedAt).toBe(federal.last_updated);
  });

  it("falls back when the API fails, is rate limited, or throws", async () => {
    for (const fetchImpl of [
      (async () => new Response("", { status: 429 })) as unknown as typeof fetch,
      (async () => new Response("", { status: 500 })) as unknown as typeof fetch,
      (async () => {
        throw new TypeError("network down");
      }) as unknown as typeof fetch,
    ]) {
      const result = await loadRates({ apiKey: "k", fetchImpl });
      expect(result.source).toBe("local-json");
      expect(result.rates.states).toEqual(states);
    }
  });

  it("falls back when the response is invalid or implausible", async () => {
    const wrongUnits = apiPayload();
    wrongUnits.federal.standard_deduction.single = 3; // not a US deduction
    const absurd = apiPayload();
    absurd.federal.single.brackets[0].rate = "x";

    for (const body of [{}, { federal: "nope" }, wrongUnits, absurd]) {
      expect((await loadRates({ apiKey: "k", fetchImpl: ok(body) })).source).toBe("local-json");
    }
  });

  it("serves fresh rates when the response is valid, without leaking the key", async () => {
    const payload = apiPayload();
    payload.federal.standard_deduction.single = 16_500;
    const result = await loadRates({ apiKey: "secret-key", fetchImpl: ok(payload) });

    expect(result.source).toBe("api-ninjas");
    expect(result.rates.federal.ordinary_income_tax.filing_statuses.single.standard_deduction).toBe(16_500);
    expect(JSON.stringify(result)).not.toContain("secret-key");
  });
});

describe("a changed state rate reaches the calculator", () => {
  afterEach(() => {
    vi.doUnmock("@/data/state_tax_2026.json");
    vi.resetModules();
  });

  async function californiaRun(stateData: unknown) {
    vi.resetModules();
    vi.doMock("@/data/state_tax_2026.json", () => ({ default: stateData }));
    const { buildComparison, quickEstimateToCalculatorInput } = await import("@/lib/tax");
    return buildComparison(
      quickEstimateToCalculatorInput(
        { agi: 150_000, itemizedExpenses: 0, donationAmount: 20_000, charityType: "public", propertyType: "cash" },
        "single",
        "CA",
        2026,
      ),
    );
  }

  it("changes state tax and the gift's tax savings", async () => {
    const base = await californiaRun(states);

    // Land the new rates the way the sync does, so this exercises the real path.
    const payload = apiPayload();
    for (const bracket of payload.states.CA.brackets) bracket.rate = bracket.rate * 1.5;
    const merged = apply(current(), mapOk(payload));
    expect(merged.errors).toEqual([]);
    const raised = await californiaRun(merged.states);

    expect(raised.scenarioA.state.tax).toBeGreaterThan(base.scenarioA.state.tax);
    expect(raised.taxSavings).toBeGreaterThan(base.taxSavings);
  });
});
