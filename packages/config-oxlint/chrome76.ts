import data from "./chrome76.data.json" with { type: "json" };

/** A DOM API the TV lacks. `owners` are the runtime prototypes the test setup removes it from. */
export type Chrome76DomApi = {
	object?: string;
	property: string;
	owners: string[];
	message: string;
};

/** The Chrome version the Tizen TV runs. */
export const chrome76Target: number = data.target;

/** The DOM APIs the TV's Chrome 76 lacks and nothing polyfills (chrome76.data.json). */
export const chrome76DomApis: Chrome76DomApi[] = data.domApis;

/** The ECMAScript and web APIs the build polyfills, in compat names (chrome76.data.json). */
export const chrome76Polyfills: string[] = data.polyfills;

/** The runtime value at a dotted path such as `Element.prototype`, or undefined when this runtime lacks it. */
export function resolveOwner(path: string): unknown {
	return path
		.split(".")
		.reduce<unknown>(
			(value, key) =>
				(value as Record<string, unknown> | undefined)?.[key],
			globalThis
		);
}
