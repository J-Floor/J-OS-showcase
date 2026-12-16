import { BrandReveal } from "@j-os/design-system";
import {
	Navigate,
	Route,
	useCurrentMatches,
	useLocation,
} from "@solidjs/router";
import { useMutation } from "convex-solidjs";
import {
	Match,
	Switch,
	createEffect,
	createMemo,
	For,
	type ParentProps,
	Show,
} from "solid-js";

import { api } from "../../convex/_generated/api";
import { AbilityProvider, Can } from "../lib/ability.tsx";
import { authClient } from "../lib/auth.ts";
import { BUILD_ID } from "../lib/buildId.ts";
import { ignoreFailure } from "../lib/call.ts";
import { APP_NAME } from "../lib/constants.ts";
import { isUpdating } from "../lib/pwaUpdates.ts";
import { consumeUpdateBoot } from "../lib/updateBoot.ts";
import { AppErrorBoundary } from "../shared/AppErrorBoundary.tsx";
import { ottPending } from "../shared/data/convex.ts";
import { useQuery } from "../shared/data/useQuery.ts";
import { LoadingScreen } from "../shared/LoadingScreen.tsx";
import { signInHref } from "../shared/signInReturn.ts";
import { NoAccess } from "../shell/NoAccess.tsx";
import { modules } from "../shell/registry.ts";
import { railLanding } from "../shell/Sidebar/brandLanding.ts";
import { Splash } from "../shell/Splash.tsx";

import { gateOf, bootViewOf, splashProgress } from "./bootMachine.ts";
import { useBootSplash } from "./useBootSplash.ts";
import { useRole } from "./useRole.ts";
import { viewKeysFor } from "./viewKeys.ts";

export function ModuleRoutes() {
	// Per-route boundary (rather than relying on AuthedGate's coarse catch-all):
	// a crash in one module's view shows the fallback in the content area while
	// the surrounding shell (Sidebar + topbar) stays alive and navigable, and
	// switching routes mounts a fresh boundary. Each route is also gated on the
	// module's ability subject, so direct navigation to a module the role can't
	// view (e.g. a non-board user opening /tasks) is blocked, not just hidden
	// from the sidebar.
	return (
		<For each={modules}>
			{(entry) => (
				<Route
					path={entry.path}
					info={{ title: entry.label }}
					component={() => {
						const View = entry.view;
						// A path change within one module keeps this boundary
						// mounted, so the path is its reset key.
						const location = useLocation();
						return (
							<AppErrorBoundary resetKey={location.pathname}>
								<Can
									I="view"
									the={entry.subject}
									fallback={<NoAccess />}
								>
									<View />
								</Can>
							</AppErrorBoundary>
						);
					}}
				/>
			)}
		</For>
	);
}

// Routes worth remembering as a landing target. `/` and `/signin` are excluded
// so we never redirect into a loop or away from a signed-out user.
const MODULE_PATHS = new Set(modules.map((entry) => entry.path));

function landingPath(last: string | null | undefined) {
	return last && MODULE_PATHS.has(last) ? last : (modules[0]?.path ?? "/");
}

/**
 * Index route (`/`): send the user to the last module route they viewed,
 * falling back to the first module. Reads it from `people.getLastPath`.
 */
export function LandingRedirect() {
	const lastPath = useQuery(api.people.getLastPath, {});
	const location = useLocation();
	return (
		// Gate on data presence, not `!isLoading()`: convex-solidjs returns
		// undefined with isLoading=false on the first render (before the live
		// query resolves), so `!isLoading()` would navigate to the fallback
		// before the path loads — making last-visited restore never work.
		// The query returns null, never undefined, once it has loaded.
		<Show when={lastPath.data() !== undefined} fallback={<LoadingScreen />}>
			{/* Carry the query along: `/?notifications=open` (the email footer
			    link) must still open the sheet on whichever page this lands. */}
			<Navigate
				href={`${landingPath(lastPath.data())}${location.search}`}
			/>
		</Show>
	);
}

/**
 * Keeps the document title as `J floor | <Page>` for the active route, reading
 * the page name from the matched route's `info.title` (set where each route is
 * declared). Falls back to `J floor` when the route carries no title (e.g. the
 * `/` redirect). One central place; renders nothing.
 */
export function PageTitleTracker() {
	const matches = useCurrentMatches();
	createEffect(() => {
		const title = matches()
			.map((entry) => entry.route.info?.title as string | undefined)
			.filter((candidate): candidate is string => Boolean(candidate))
			.at(-1);
		document.title = title ? `${APP_NAME} | ${title}` : APP_NAME;
	});
	return null;
}

/**
 * Persists the current route to the user's person row whenever it changes,
 * so `LandingRedirect` can restore it later (cross-device). Renders nothing.
 */
export function LastPathTracker() {
	const location = useLocation();
	const setLastPath = useMutation(api.people.setLastPath);
	createEffect(() => {
		const path = location.pathname;
		if (MODULE_PATHS.has(path))
			// Remembering the page is best effort: a failure has nobody to tell.
			ignoreFailure(setLastPath.mutateAsync({ path }));
	});
	return null;
}

/**
 * Records an anonymous view of each page and entity that comes on screen
 * (`appViews.recordView`). Sends only keys the previous location did not
 * show; the server counts each person once per key per day. Renders nothing.
 */
export function ViewTracker() {
	const location = useLocation();
	const recordView = useMutation(api.appViews.recordView);
	let shown = new Set<string>();
	createEffect(() => {
		const keys = viewKeysFor(
			location.pathname,
			new URLSearchParams(location.search)
		);
		for (const key of keys)
			// Counting is best effort: a failure has nobody to tell.
			if (!shown.has(key))
				ignoreFailure(recordView.mutateAsync({ key, build: BUILD_ID }));
		shown = new Set(keys);
	});
	return null;
}

/**
 * Boot gate. Resolves session + role + onboarding up front and shows the
 * {@link Splash} until ALL are known, so the app never flashes an intermediate
 * state (e.g. <NoAccess /> while the role query is still loading) on the way in.
 * Once resolved, the decision is made in one pass:
 *  - signed out        → /signin (not a permission problem)
 *  - needs onboarding  → /onboarding
 *  - insufficient role → <NoAccess />
 *  - otherwise         → the app, with the CASL ability provided
 */
export function RoleGate(props: ParentProps) {
	const session = authClient.useSession();
	const location = useLocation();
	const role = useRole();
	const onboarding = useQuery(api.onboarding.getState, {});

	function signedIn() {
		return Boolean(session().data);
	}
	const lastPath = useQuery(api.people.getLastPath, {}, () => ({
		enabled: signedIn() && location.pathname === "/",
	}));
	const isSessionPending = createMemo(
		() => session().isPending || ottPending()
	);
	const gate = createMemo(() =>
		gateOf({
			isSessionPending: isSessionPending(),
			isSignedIn: signedIn(),
			role: role.data(),
			needsOnboarding: onboarding.data()?.needsOnboarding,
		})
	);
	const page = createMemo(() => {
		let path = location.pathname;
		if (path === "/") {
			const last = lastPath.data();
			if (last === undefined) return last;
			path = landingPath(last);
		}
		return modules.find((entry) => entry.path === path) ?? null;
	});
	const entry = consumeUpdateBoot() ? "paint" : "growth";
	const { state: splash, onComplete } = useBootSplash({ entry, gate, page });
	const progress = createMemo(() =>
		entry === "growth"
			? splashProgress(splash(), !isSessionPending() && signedIn())
			: undefined
	);
	const view = createMemo(() => bootViewOf(gate(), splash()));
	function appRole() {
		const current = view();
		return current.kind === "app" ? current.role : undefined;
	}

	return (
		<BrandReveal
			ready={view().kind !== "splash"}
			animate={gate().kind === "app" && !isUpdating()}
			splash={<Splash progress={progress()} onComplete={onComplete} />}
			landing={railLanding}
		>
			<AppErrorBoundary>
				<Switch>
					<Match when={view().kind === "signedOut"}>
						<Navigate
							href={signInHref(
								`${location.pathname}${location.search}`
							)}
						/>
					</Match>
					<Match when={view().kind === "needsOnboarding"}>
						<Navigate href="/onboarding" />
					</Match>
					<Match when={view().kind === "noAccess"}>
						<NoAccess />
					</Match>
					<Match when={appRole()}>
						{(currentRole) => (
							<AbilityProvider role={currentRole()}>
								{props.children}
							</AbilityProvider>
						)}
					</Match>
				</Switch>
			</AppErrorBoundary>
		</BrandReveal>
	);
}
