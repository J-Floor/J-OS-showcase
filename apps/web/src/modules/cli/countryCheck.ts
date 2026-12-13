/** How the viewer's country compares with the machine's. `machineUnknown`
 *  when the viewer's country is known but the network lookup finished without
 *  one for the machine (US registries publish none): the page then asks for
 *  care. `unknown` otherwise, and then the page shows no comparison at all. */
type CountryComparison = "same" | "different" | "machineUnknown" | "unknown";

/** Compares the machine's country with the viewer's. `viewer` is undefined
 *  while the viewer's country is still loading; `hasLookupAnswered` says whether the
 *  machine's network lookup has answered. */
export function compareCountries(
	machine: string | null,
	viewer: string | null | undefined,
	hasLookupAnswered: boolean
): CountryComparison {
	if (typeof viewer !== "string") return "unknown";
	if (typeof machine !== "string")
		return hasLookupAnswered ? "machineUnknown" : "unknown";
	return machine === viewer ? "same" : "different";
}
