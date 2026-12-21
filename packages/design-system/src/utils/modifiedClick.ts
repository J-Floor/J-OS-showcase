/** A click the browser should keep: another button, or with a modifier key
 *  (a new tab or window). */
export function isModifiedClick(event: MouseEvent): boolean {
	return (
		event.button !== 0 ||
		event.altKey ||
		event.ctrlKey ||
		event.metaKey ||
		event.shiftKey
	);
}
