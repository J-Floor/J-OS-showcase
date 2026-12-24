import "solid-devtools";
// Side-effect import: starts listening for `beforeinstallprompt` before render,
// so the install pill (which mounts late, inside the authed shell) doesn't miss
// the early-firing event. Must stay at the top, ahead of the first render.
import "./shared/pwaInstall.ts";
import {
	JFloorProvider,
	Toast,
	readStored,
	writeStored,
} from "@j-os/design-system";
import { Route, Router } from "@solidjs/router";
import { ConvexProvider } from "convex-solidjs";
import type { ParentProps } from "solid-js";
import { render } from "solid-js/web";
// Registered from app code (vite.config.ts sets `injectRegister: false`) so
// pwaUpdates.ts can drive `registration.update()` on focus and hourly — see
// that module for why. Only resolves under `vite`/`vite build`; the plugin
// (and this import) is absent under Vitest (`mode === 'test'`), and no test
// renders this entry file.
import { registerSW } from "virtual:pwa-register";

import { App, ModuleRoutes } from "./app.tsx";
import { APP_ROOT_ID } from "./lib/constants.ts";
import {
	isUpdating,
	startPwaUpdateChecks,
	startReloadOnUpdate,
} from "./lib/pwaUpdates.ts";
import { expireUnusedUpdateBoot } from "./lib/updateBoot.ts";
import { SignIn } from "./modules/auth/SignIn.tsx";
import {
	CLI_APPROVE_PARAM,
	CLI_LOGIN_PARAM,
	CliLegacyRedirect,
} from "./modules/cli/entity.ts";
import { OnboardingRoute } from "./modules/onboarding/OnboardingRoute.tsx";
import { PrivacyPolicy } from "./modules/privacy/PrivacyPolicy.tsx";
import { ConfirmApplication } from "./modules/signup/ConfirmApplication.tsx";
import { SignUp } from "./modules/signup/SignUp.tsx";
import { TvPairRoute } from "./modules/space/entity.ts";
import { EventInviteConfirm } from "./modules/visitor/EventInviteConfirm.tsx";
import { VisitorConfirm } from "./modules/visitor/VisitorConfirm.tsx";
import { VisitorRegister } from "./modules/visitor/VisitorRegister.tsx";
import { LandingRedirect, PageTitleTracker } from "./routing/index.tsx";
import { AppErrorBoundary } from "./shared/AppErrorBoundary.tsx";
import { bindConvexAuth, convex } from "./shared/data/convex.ts";
import { toaster } from "./shared/toaster.ts";
import { NoAccess } from "./shell/NoAccess.tsx";
import { ThemeColorMeta } from "./shell/ThemeColorMeta.tsx";
import { seasonalThemeOn } from "./shell/themes/index.ts";
import { UpdateGate } from "./shell/UpdateGate.tsx";
import { UpdatingOverlay } from "./shell/UpdatingOverlay.tsx";

function Root(props: ParentProps) {
	bindConvexAuth();
	expireUnusedUpdateBoot();
	return (
		<JFloorProvider seasonal={seasonalThemeOn(new Date())}>
			<ThemeColorMeta />
			<ConvexProvider client={convex}>
				<PageTitleTracker />
				<UpdateGate>
					<AppErrorBoundary>{props.children}</AppErrorBoundary>
				</UpdateGate>
			</ConvexProvider>
			{/* Outside the route gate, so a failure toasts on every screen,
			    including the no-access one. */}
			<Toast toaster={toaster} />
			<UpdatingOverlay onLogoComplete={onLogoComplete} />
		</JFloorProvider>
	);
}

const PRELOAD_RELOAD_COOLDOWN_MS = 10_000;

// PWA `registerType: 'autoUpdate'` purges old precaches on a new deploy. A tab
// left open across that deploy can then fail to `import()` a page chunk it
// has not visited yet (the file the browser/SW cached is gone), which Vite
// surfaces as a `vite:preloadError` on `window`. Reloading once recovers —
// the fresh HTML references the new chunk hashes — but a genuinely broken
// chunk (not a stale-deploy 404) must not reload forever, so a sessionStorage
// timestamp caps it to at most one forced reload per 10s.
window.addEventListener("vite:preloadError", () => {
	if (isUpdating()) return;
	const key = "jf:lastPreloadErrorReload";
	const last = readStored("session", key).map((stored) =>
		Number(stored ?? "0")
	);
	// sessionStorage unavailable (private mode / blocked) means there is no
	// loop guard, so do NOT reload: a genuinely broken chunk would reload
	// forever. Let the import rejection surface to the route's
	// <AppErrorBoundary> instead.
	if (last.isErr() || Date.now() - last.value < PRELOAD_RELOAD_COOLDOWN_MS)
		return;
	const marked = writeStored("session", key, String(Date.now()));
	if (marked.isErr()) return;
	window.location.reload();
});

// Captures the controlling worker now, before registration can change it.
const {
	watch: watchRegistration,
	onNeedReload,
	onLogoComplete,
} = startReloadOnUpdate();

function onRegisteredSW(
	_swUrl: string,
	registration: ServiceWorkerRegistration | undefined
): void {
	startPwaUpdateChecks(registration);
	watchRegistration(registration);
}

registerSW({ onRegisteredSW, onNeedReload });

render(
	() => (
		<Router root={Root}>
			<Route
				path="/signin"
				component={SignIn}
				info={{ title: "Sign in" }}
			/>
			<Route
				path="/sign-up"
				component={SignUp}
				info={{ title: "Sign up" }}
			/>
			<Route
				path="/apply/confirm"
				component={ConfirmApplication}
				info={{ title: "Confirm application" }}
			/>
			<Route
				path="/visitor"
				component={VisitorRegister}
				info={{ title: "Visitor registration" }}
			/>
			<Route
				path="/visitor/confirm"
				component={VisitorConfirm}
				info={{ title: "Confirm visit" }}
			/>
			<Route
				path="/event/confirm"
				component={EventInviteConfirm}
				info={{ title: "Confirm invite" }}
			/>
			<Route
				path="/onboarding"
				component={OnboardingRoute}
				info={{ title: "Onboarding" }}
			/>
			<Route
				path="/privacy"
				component={PrivacyPolicy}
				info={{ title: "Privacy" }}
			/>
			<Route path="/" component={App}>
				<Route path="/" component={LandingRedirect} />
				<ModuleRoutes />
				<Route
					path="/tv/pair"
					component={() => <TvPairRoute noAccess={<NoAccess />} />}
					info={{ title: "Pair TV" }}
				/>
				{/* The CLI links open the CLI overlay over the page on screen. */}
				<Route
					path="/cli/login"
					component={() => (
						<CliLegacyRedirect
							param={CLI_LOGIN_PARAM}
							from="code"
						/>
					)}
					info={{ title: "Sign in a CLI" }}
				/>
				<Route
					path="/cli/approve"
					component={() => (
						<CliLegacyRedirect
							param={CLI_APPROVE_PARAM}
							from="id"
						/>
					)}
					info={{ title: "Approve command" }}
				/>
				{/* Unknown URL under the app shell: send the user to their last
				    visited page (or the default module), same as `/`. */}
				<Route path="*" component={LandingRedirect} />
			</Route>
		</Router>
	),
	document.getElementById(APP_ROOT_ID)!
);
