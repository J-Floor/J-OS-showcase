import { fireEvent } from "@solidjs/testing-library";

/** An editable date or time segment, found by its type: "day", "month",
 *  "year", "hour" or "minute". */
export function segment(type: string): HTMLElement {
	const element = document.querySelector<HTMLElement>(
		`[data-part="segment"][data-editable][data-type="${type}"]`
	);
	if (!element) throw new Error(`segment "${type}" not found`);
	return element;
}

export function segmentText(type: string): string | null {
	return segment(type).textContent;
}

/** Focuses a segment and types each character into it. Digits reach the
 *  segment as `beforeinput` (zag reads the typed data there), not keydown. */
export function typeInto(type: string, text: string): void {
	const element = segment(type);
	element.focus();
	for (const char of text) {
		fireEvent(
			element,
			new InputEvent("beforeinput", {
				data: char,
				inputType: "insertText",
				bubbles: true,
				cancelable: true,
			})
		);
	}
}

/** Backspace twice empties a 2-digit segment. */
export function clearSegment(type: string): void {
	const element = segment(type);
	element.focus();
	fireEvent.keyDown(element, { key: "Backspace" });
	fireEvent.keyDown(element, { key: "Backspace" });
}

export function flush(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}
