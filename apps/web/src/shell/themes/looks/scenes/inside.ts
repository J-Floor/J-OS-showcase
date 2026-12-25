/** Whether a point of the window lies in an element's box, edges included. */
export function isInside(element: HTMLElement, x: number, y: number): boolean {
	const box = element.getBoundingClientRect();
	return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}
