import {
	MemoryRouter,
	Route,
	createMemoryHistory,
	type MemoryHistory,
} from "@solidjs/router";
import { render } from "@solidjs/testing-library";
import type { JSX } from "solid-js";

import { AbilityProvider, type Role } from "../src/lib/ability.tsx";

type RenderAsResult = ReturnType<typeof render> & {
	history: MemoryHistory | undefined;
};

/** A history standing at `at`, so a view mounts at that URL. */
function historyAt(at: string): MemoryHistory {
	const history = createMemoryHistory();
	history.set({ value: at, scroll: false, replace: true });
	return history;
}

/**
 * Mounts a view for one role, as the tests of sheets and pages need it. Without
 * `at` there is no router (a sheet reads no route). With `at`, the view mounts
 * on a "*" route at that URL, and the history it starts from is returned so a
 * test can read where the view navigated (undefined without `at`).
 */
export function renderAs(
	role: Role,
	view: () => JSX.Element,
	options: { at?: string } = {}
): RenderAsResult {
	const mounted = () => (
		<AbilityProvider role={role}>{view()}</AbilityProvider>
	);
	if (options.at === undefined)
		return { ...render(mounted), history: undefined };
	const history = historyAt(options.at);
	const result = render(() => (
		<MemoryRouter history={history}>
			<Route path="*" component={mounted} />
		</MemoryRouter>
	));
	return { ...result, history };
}

/** Every tab toolbar on screen holds a control: none is an empty pill. */
export function everyToolbarHoldsAControl(): boolean {
	return Array.from(
		document.querySelectorAll('[data-part="tab-actions"]')
	).every((toolbar) => toolbar.querySelector("button, a, input") !== null);
}
