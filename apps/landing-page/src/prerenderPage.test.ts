import { describe, expect, it } from "vitest";

import { assemblePage } from "./prerenderPage.ts";

const template =
	'<head><!--head--></head><body><div id="root"><!--app--></div></body>';

describe("prerendered page assembly", () => {
	it("fills the head, the root data and the app markup", () => {
		const page = assemblePage(template, {
			head: "<title>T</title>",
			html: "<main>Hi</main>",
			renderedAt: 42,
			events: [{ name: "A", startsAt: 0, endsAt: 1 }],
		});
		expect(page).toBe(
			'<head><title>T</title></head><body><div id="root" data-rendered-at="42" data-events="[{&quot;name&quot;:&quot;A&quot;,&quot;startsAt&quot;:0,&quot;endsAt&quot;:1}]"><main>Hi</main></div></body>'
		);
	});

	it("inserts board-entered text literally, without replacement patterns", () => {
		const text = "Pay $$5 for $& and $' or $`";
		const page = assemblePage(template, {
			head: `<meta content="${text}">`,
			html: `<p>${text}</p>`,
			renderedAt: 1,
			events: [{ name: text, startsAt: 0, endsAt: 1 }],
		});
		expect(page).toContain(`<meta content="${text}">`);
		expect(page).toContain(`<p>${text}</p>`);
		expect(page).toContain("Pay $$5 for $&amp; and $' or $`");
	});

	it("escapes the event JSON for an HTML attribute", () => {
		const page = assemblePage(template, {
			head: "",
			html: "",
			renderedAt: 1,
			events: [{ name: '<a href="x">&</a>' }],
		});
		expect(page).toContain(
			'data-events="[{&quot;name&quot;:&quot;&lt;a href=\\&quot;x\\&quot;&gt;&amp;&lt;/a&gt;&quot;}]"'
		);
	});
});
