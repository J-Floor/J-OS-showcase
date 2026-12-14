/** The one place the TV app creates DOM nodes: an element of a tag, with an optional class. */
export function createElement<Tag extends keyof HTMLElementTagNameMap>(
	tag: Tag,
	className = ""
): HTMLElementTagNameMap[Tag] {
	const node = document.createElement(tag);
	if (className) node.className = className;
	return node;
}
