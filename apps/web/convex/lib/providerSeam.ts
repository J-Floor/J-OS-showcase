/**
 * A test seam for a provider. A provider object is not a Convex value, so a
 * test sets it here instead of passing it through an action's args. Production
 * leaves it undefined. Reset it to `undefined` in an `afterEach`.
 */
export function createProviderSeam<Provider>(): {
	inject: (provider: Provider | undefined) => void;
	injected: () => Provider | undefined;
} {
	let current: Provider | undefined;
	return {
		inject(provider) {
			current = provider;
		},
		injected: () => current,
	};
}
