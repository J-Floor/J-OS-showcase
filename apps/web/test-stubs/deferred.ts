/** A promise a test settles by hand, to hold an async step open. */
export function deferred(): { promise: Promise<void>; settle: () => void } {
	let resolve: (() => void) | undefined;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return {
		promise,
		settle: () => {
			resolve?.();
		},
	};
}
