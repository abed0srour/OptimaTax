import { loadRates } from "@/lib/tax-rates/load-rates";

// Cached for 24 hours and revalidated in the background. API_NINJAS_KEY is read
// here, on the server, and is never sent to the browser (no NEXT_PUBLIC_ prefix).
export const dynamic = "force-static";
export const revalidate = 86400;

export async function GET() {
  const payload = await loadRates({
    apiKey: process.env.API_NINJAS_KEY,
    init: { next: { revalidate } },
  });
  return Response.json(payload);
}
