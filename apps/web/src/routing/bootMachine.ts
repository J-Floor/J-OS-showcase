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
type AnimationPhase = SplashEntry | "done";

export type SplashState =
	| { kind: "waiting"; animation: AnimationPhase }
	| { kind: "warming"; animation: AnimationPhase; pageReady: boolean }
	| { kind: "lifted" };

type SplashWaitFor = "nothing" | "animationOnly" | "page";

export type SplashEvent =
	| { type: "decided"; waitFor: SplashWaitFor }
	| { type: "pageChanged" }
	| { type: "pageReady" }
	| { type: "animationDone" }
	| { type: "capElapsed" };

function settle(animation: AnimationPhase, isPageReady: boolean): SplashState {
	return animation === "done" && isPageReady
		? { kind: "lifted" }
		: {
				kind: "warming",
				animation,
				pageReady: isPageReady,
			};
}

function decide(
	state: Exclude<SplashState, { kind: "lifted" }>,
	waitFor: SplashWaitFor
): SplashState {
	if (waitFor === "nothing") return { kind: "lifted" };
	return settle(
		state.animation,
		waitFor === "animationOnly" ||
			(state.kind === "warming" && state.pageReady)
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
		case "pageChanged":
			return state.kind === "warming"
				? settle(state.animation, false)
				: state;
		case "animationDone":
			return state.kind === "waiting"
				? { kind: "waiting", animation: "done" }
				: settle("done", state.pageReady);
		case "pageReady":
		case "capElapsed":
			return state.kind === "warming"
				? settle(state.animation, true)
				: state;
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
