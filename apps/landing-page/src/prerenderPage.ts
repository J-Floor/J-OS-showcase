/** Pure page assembly for `scripts/prerender.mjs` (which Bun runs, importing this file directly). */
function escapeAttribute(value: string) {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
}
/** Fills the built `index.html` template. Function replacers keep `$&`, `$'` and friends in board-entered text literal. */
export function assemblePage(
	template: string,
	page: { head: string; html: string; renderedAt: number; events: unknown }
) {
	const root = `id="root" data-rendered-at="${page.renderedAt}" data-events="${escapeAttribute(JSON.stringify(page.events))}"`;
	return template
		.replace("<!--head-->", () => page.head)
		.replace('id="root"', () => root)
		.replace("<!--app-->", () => page.html);
}
