/** Whether two arrays hold the same items in the same order. */
export function shallowArrayEquals<Item>(
	left: readonly Item[],
	right: readonly Item[]
): boolean {
	return (
		left.length === right.length &&
		left.every((item, index) => item === right[index])
	);
}
