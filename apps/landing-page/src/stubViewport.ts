import { vi } from "vitest";

/** Test helper: a `matchMedia` whose phone match can be changed mid-test. */
export function stubViewport(isPhone: boolean) {
	let isMatching = isPhone;
	let notify: () => void = vi.fn();
	vi.stubGlobal("matchMedia", () => ({
		get matches() {
			return isMatching;
		},
		addEventListener: (_event: string, callback: () => void) => {
			notify = callback;
		},
		removeEventListener: vi.fn(),
	}));
	return (isNextPhone: boolean) => {
		isMatching = isNextPhone;
		notify();
	};
}
