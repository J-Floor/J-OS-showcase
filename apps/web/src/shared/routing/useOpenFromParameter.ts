import { useCurrentMatches, useSearchParams } from "@solidjs/router";
import { createEffect } from "solid-js";

/**
 * Opens a sheet from a deep-link param (`?param=value`), then strips the param
 * so a reload or a shared URL does not reopen it. Call it once, from a
 * component mounted under the router.
 */
export function useOpenFromParameter(
	parameter: string,
	value: string,
	open: () => void
): void {
	const [params, setParams] = useSearchParams();
	const matches = useCurrentMatches();
	createEffect(() => {
		if (params[parameter] !== value) return;
		open();
		// A redirect route (`/` and unknown URLs, see LandingRedirect) has no
		// title. Stripping the param while it is still redirecting replaces its
		// navigation, so the user is stranded on the redirect. Wait until a real
		// page is matched; the redirect carries the query there. A bare
		// `pathname === "/"` check misses the `*` route, which redirects too.
		// A titleless non-redirect route keeps the param in the URL (harmless).
		if (!matches().some((match) => match.route.info?.title)) return;
		setParams({ [parameter]: undefined }, { replace: true });
	});
}
