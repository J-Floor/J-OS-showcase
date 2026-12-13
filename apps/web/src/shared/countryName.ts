import { Result } from "neverthrow";

import { LOCALE } from "../../convex/lib/time.ts";

const REGION_NAMES = new Intl.DisplayNames([LOCALE], { type: "region" });

const regionName = Result.fromThrowable(
	(code: string) => REGION_NAMES.of(code),
	() => "InvalidRegionCode"
);

/** English name for an ISO 3166 alpha-2 code; anything else comes back as is. */
export function countryName(code: string): string {
	return regionName(code)
		.map((name) => name ?? code)
		.unwrapOr(code);
}
