/** A width and a height, in pixels. */
export type Size = { width: number; height: number };

/** The size an element is laid out at, without its borders. */
export function sizeOf(root: HTMLElement): Size {
	return { width: root.clientWidth, height: root.clientHeight };
}
