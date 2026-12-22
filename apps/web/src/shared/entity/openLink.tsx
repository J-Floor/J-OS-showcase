import { invariant } from "@j-os/result";
import {
	type Accessor,
	createContext,
	createEffect,
	useContext,
} from "solid-js";

/**
 * How the app opens an in-app link to a record: a peek over the page on
 * screen when the link names a record the viewer may open (it grows out of
 * the row's title link), else the link's page. Always a peek, also on the
 * record's own page: the link may stand on another tab or in a sheet, which the
 * page's own sheet would take the viewer away from. Use `RecordLink` or
 * `PersonListItem` rather than calling it. The shell provides it, since only the
 * shell knows every record kind.
 */
export type OpenLink = {
	/** `beforeNavigate` runs only when the link goes to its page, not for a
	 *  peek: an inbox closes itself first. */
	open: (href: string, options?: { beforeNavigate?: () => void }) => void;
	/** Loads the peek a link would open, so its morph finds it ready. */
	warm: (href: string) => void;
};

export const OpenLinkContext = createContext<OpenLink>();

/** Warms the peek each href opens as the hrefs change. A touch screen has no
 *  hover, so the tap itself would be too late for the morph. */
export function useWarmLinks(hrefs: Accessor<readonly string[]>): void {
	const links = useOpenLink();
	createEffect(() => {
		for (const href of hrefs()) links.warm(href);
	});
}

/** The shell's link opener. It must be mounted under `OpenLinkProvider`
 *  (see ShellBody in app.tsx); without it, links would navigate and warm
 *  nothing with no sign of it, so a missing provider throws. */
export function useOpenLink(): OpenLink {
	const provided = useContext(OpenLinkContext);
	invariant(
		provided,
		"useOpenLink needs an <OpenLinkProvider> above it (see ShellBody in app.tsx)."
	);
	return provided;
}
