import { type ACCESS_TIERS, isAccessTier } from "../../convex/lib/roles.ts";
type AccessTier = (typeof ACCESS_TIERS)[number];

type GateFacts = {
	isSessionPending: boolean;
	isSignedIn: boolean;
	/** `undefined` until the query has answered. */
	role: string | undefined;
	needsOnboarding: boolean | undefined;
};

export type Gate =
	| { kind: "pending" }
	| { kind: "signedOut" }
	| { kind: "needsOnboarding" }
	| { kind: "noAccess" }
	| { kind: "app"; role: AccessTier };

export function gateOf(facts: GateFacts): Gate {
	if (facts.isSessionPending) return { kind: "pending" };
	if (!facts.isSignedIn) return { kind: "signedOut" };
	if (facts.role === undefined || facts.needsOnboarding === undefined)
		return { kind: "pending" };
	if (facts.needsOnboarding) return { kind: "needsOnboarding" };
	return isAccessTier(facts.role)
		? { kind: "app", role: facts.role }
		: { kind: "noAccess" };
}

export type SplashEntry = "growth" | "paint";
type AnimationPhase = SplashEntry | "holding" | "done";
const SESSION_PENDING = 0.05;
const SIGNED_IN = 0.25;
const pageProgress = {
	locating: 0.45,
	known: 0.55,
	chunk: 0.75,
	ready: 1,
	capped: 1,
};
type PagePhase = keyof typeof pageProgress;

export type SplashState =
	| { kind: "waiting"; animation: AnimationPhase }
	| { kind: "warming"; animation: AnimationPhase; page: PagePhase }
	| { kind: "lifted" };

export function splashProgress(state: SplashState, isSignedIn: boolean) {
	if (state.kind === "lifted" || state.animation !== "growth") return 1;
	if (state.kind === "waiting")
		return isSignedIn ? SIGNED_IN : SESSION_PENDING;
	return pageProgress[state.page];
}

type SplashWaitFor = "nothing" | "animationOnly" | "path" | "page";

export type SplashEvent =
	| { type: "decided"; waitFor: SplashWaitFor | undefined }
	| { type: "chunkSettled" }
	| { type: "pageReady" }
	| { type: "logoComplete" }
	| { type: "animationDone" }
	| { type: "capElapsed" };

function settle(animation: AnimationPhase, page: PagePhase): SplashState {
	return animation === "done" && (page === "ready" || page === "capped")
		? { kind: "lifted" }
		: { kind: "warming", animation, page };
}

function decide(
	state: ActiveSplash,
	waitFor: SplashWaitFor | undefined
): SplashState {
	if (!waitFor) return { kind: "waiting", animation: state.animation };
	if (waitFor === "nothing") return { kind: "lifted" };
	if (state.kind === "warming" && state.page === "capped") return state;
	if (waitFor === "animationOnly") return settle(state.animation, "ready");
	return settle(state.animation, waitFor === "path" ? "locating" : "known");
}

type ActiveSplash = Exclude<SplashState, { kind: "lifted" }>;
function updateAnimation(
	state: ActiveSplash,
	event: "logoComplete" | "animationDone"
): SplashState {
	if (event === "logoComplete")
		return state.animation === "growth"
			? { ...state, animation: "holding" }
			: state;
	if (state.animation !== "holding" && state.animation !== "paint")
		return state;
	return state.kind === "waiting"
		? { kind: "waiting", animation: "done" }
		: settle("done", state.page);
}

function updatePage(
	state: ActiveSplash,
	event: "chunkSettled" | "pageReady" | "capElapsed"
): SplashState {
	if (state.kind === "waiting") return state;
	if (event === "capElapsed") return settle(state.animation, "capped");
	if (state.page !== "known" && state.page !== "chunk") return state;
	return settle(
		state.animation,
		event === "chunkSettled" ? "chunk" : "ready"
	);
}

export function transitionBoot(
	state: SplashState,
	event: SplashEvent
): SplashState {
	if (state.kind === "lifted") return state;
	switch (event.type) {
		case "decided":
			return decide(state, event.waitFor);
		case "logoComplete":
		case "animationDone":
			return updateAnimation(state, event.type);
		case "chunkSettled":
		case "pageReady":
		case "capElapsed":
			return updatePage(state, event.type);
	}
}

export function splashWaitFor(
	gate: Gate,
	hasPage: boolean
): SplashWaitFor | undefined {
	if (gate.kind === "pending") return undefined;
	if (gate.kind === "signedOut") return "nothing";
	return gate.kind === "app" && hasPage ? "page" : "animationOnly";
}

export function bootViewOf(
	gate: Gate,
	splash: SplashState
): Gate | { kind: "splash" } {
	return gate.kind === "pending" || splash.kind !== "lifted"
		? { kind: "splash" }
		: gate;
}
