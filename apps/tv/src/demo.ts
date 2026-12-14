import { createElement } from "./dom.ts";
import { renderQr } from "./qr.ts";

/** Where the demo's QR codes point. Public J floor pages only. */
export const DEMO_WEBSITE_URL = "https://thejfloor.com";
export const DEMO_LINKEDIN_URL = "https://www.linkedin.com/company/j-floor/";

type DemoPage = "logo" | "links";

export type Demo = {
	element: HTMLElement;
	/** Shows one page; the left/right remote keys flip between them. */
	show: (page: DemoPage) => void;
	current: () => DemoPage;
};

function element(className: string, tag: "div" | "p" = "div"): HTMLElement {
	return createElement(tag, className);
}

function qrColumn(label: string, url: string): HTMLElement {
	const column = element("tv-demo-column");
	const qr = element("qr");
	qr.append(renderQr(url));
	const caption = element("tv-demo-caption", "p");
	caption.textContent = label;
	column.append(qr, caption);
	return column;
}

/** The demo layer: page "logo" is the full logo alone, page "links" is the logo on top with two QR codes. */
export function createDemo(): Demo {
	const root = element("tv-demo");
	const logoPage = element("tv-demo-page tv-demo-logo-page");
	logoPage.append(element("tv-demo-logo tv-demo-logo-large"));
	const linksPage = element("tv-demo-page tv-demo-links-page");
	const row = element("tv-demo-row");
	row.append(
		qrColumn("thejfloor.com", DEMO_WEBSITE_URL),
		qrColumn("LinkedIn", DEMO_LINKEDIN_URL)
	);
	linksPage.append(element("tv-demo-logo tv-demo-logo-small"), row);
	root.append(logoPage, linksPage);

	let page: DemoPage = "logo";
	function show(next: DemoPage): void {
		page = next;
		logoPage.hidden = next !== "logo";
		linksPage.hidden = next !== "links";
	}
	show("logo");
	return { element: root, show, current: () => page };
}
