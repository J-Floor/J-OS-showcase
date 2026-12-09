import { fireEvent, screen } from "@solidjs/testing-library";

/** Waits one macrotask: the effects and promise settles queued so far run. */
export function flush(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

/** Waits one microtask: a field that follows a prop change one microtask late has run. */
export async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
}

/** Opens the select labelled `label` and picks `option` from its list. */
export async function pickOption(label: string, option: string): Promise<void> {
	fireEvent.click(screen.getByRole("combobox", { name: label }));
	fireEvent.click(await screen.findByRole("option", { name: option }));
}
