import { useSearchParams } from "@solidjs/router";
import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import {
	createEffect,
	createMemo,
	createSignal,
	Show,
	type Accessor,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { authClient } from "../../lib/auth.ts";
import { call } from "../../lib/call.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { createCaptcha } from "../../shared/publicForm/turnstile.ts";

import { BadgePage } from "./badge/BadgePage.tsx";
import {
	RegisterFace,
	SentFace,
	StatusFace,
	StatusUnder,
	type View,
} from "./RegisterFaces.tsx";
import { createRegistration, type RegisterOutcome } from "./registration.ts";

type CheckInStatus = "idle" | "pending" | "done" | "denied";

type PublicEvent = FunctionReturnType<typeof api.events.getEventPublic>;
type EventQuery = Pick<
	ReturnType<typeof useQuery<typeof api.events.getEventPublic>>,
	"data"
>;
type Session = ReturnType<typeof authClient.useSession>;

/**
 * Tracks the single async check-in attempt for a signed-in visitor: the
 * effect fires the mutation once, while still "idle", and settles it to
 * "done" or "denied" so it never fires twice for the same page load.
 */
function createCheckInStatus(options: {
	session: Session;
	event: EventQuery;
	eventId: Accessor<string | null>;
}): Accessor<CheckInStatus> {
	const checkIn = useMutation(api.eventCheckIn.checkInToEvent);
	const [checkInStatus, setCheckInStatus] =
		createSignal<CheckInStatus>("idle");

	createEffect(() => {
		const user = options.session().data?.user;
		const data = options.event.data();
		const id = options.eventId();
		if (
			checkInStatus() !== "idle" ||
			!user ||
			!id ||
			data === null ||
			data === undefined
		)
			return;
		setCheckInStatus("pending");
		// A refusal drops the visitor back onto the registration form, which is
		// where they would have registered anyway.
		void call(
			checkIn.mutateAsync({ eventId: id as Id<"events"> }),
			"Could not check you in."
		).then((result) => {
			setCheckInStatus(result.isOk() ? "done" : "denied");
		});
	});
	return checkInStatus;
}

/** What the page shows, from the link, the event, the session, the check-in
 *  attempt and the registration outcome, in that order of precedence. */
function pageView(options: {
	eventId: string | null;
	data: PublicEvent | undefined;
	user: { name: string } | undefined;
	isSessionKnown: boolean;
	checkInStatus: CheckInStatus;
	outcome: RegisterOutcome | null;
}): View {
	const { eventId, data, user, checkInStatus, outcome } = options;
	if (!eventId) return { kind: "missing-link" };
	if (data === undefined) return { kind: "loading" };
	if (data === null) return { kind: "not-found" };
	if (data.ended) return { kind: "ended" };

	// Session resolution is async (a /get-session fetch); until it settles
	// treat it like any other loading state rather than assuming signed-out
	// and flashing the form for a member who is actually signed in.
	if (!options.isSessionKnown) return { kind: "loading" };

	if (user && checkInStatus !== "denied")
		return checkInStatus === "done"
			? { kind: "checked-in", name: user.name }
			: { kind: "loading" };
	return outcomeView(outcome, data.name);
}

/** What a visitor who is not being checked in sees: the form until a
 *  registration comes back, then what it said. */
function outcomeView(outcome: RegisterOutcome | null, name: string): View {
	if (outcome === "pending") return { kind: "pending" };
	if (outcome === "no-event") return { kind: "not-found" };
	return outcome === "ended" ? { kind: "ended" } : { kind: "form", name };
}

/** The event the link names (`?event=<id>`), and its public details. */
function createVisitorEvent() {
	const [params] = useSearchParams();
	const eventIdParameter = createMemo<string | null>(() => {
		const raw = params.event;
		return typeof raw === "string" && raw.trim() !== "" ? raw : null;
	});

	const event = useQuery(
		api.events.getEventPublic,
		() => ({ eventId: (eventIdParameter() ?? "") as Id<"events"> }),
		() => ({
			enabled: eventIdParameter() !== null,
			keepPreviousData: false,
		})
	);
	return { eventIdParameter, event };
}

/**
 * Public `/visitor?event=<id>` page a scanned event QR code lands on. The
 * page is one visitor badge (`BadgePage`) that stays mounted through every
 * state: the form, the sent side, and the states around them.
 *
 * A signed-in, entitled member is checked in directly via
 * `eventCheckIn.checkInToEvent` — no form. Everyone else (signed-out, or a
 * signed-in-but-not-entitled visitor) fills in the badge, gated by invisible
 * Cloudflare Turnstile, which submits via `visitors.registerVisitor` (which
 * emails a confirm link — see `VisitorConfirm` for what happens next).
 */
export function VisitorRegister() {
	const session = authClient.useSession();
	const { eventIdParameter, event } = createVisitorEvent();
	const checkInStatus = createCheckInStatus({
		session,
		event,
		eventId: eventIdParameter,
	});
	const captcha = createCaptcha("visitor");
	const registration = createRegistration({
		eventId: eventIdParameter,
		captcha,
	});

	// The session is loaded once. Coming back from another app refetches it and
	// says "pending" again, which must not take the badge back to loading.
	const isSessionKnown = createMemo<boolean>(
		(wasKnown) => wasKnown || !session().isPending,
		false
	);

	const view = createMemo<View>(() =>
		pageView({
			eventId: eventIdParameter(),
			data: event.data(),
			user: session().data?.user,
			isSessionKnown: isSessionKnown(),
			checkInStatus: checkInStatus(),
			outcome: registration.outcome(),
		})
	);
	function eventName() {
		return event.data()?.name ?? "Visitor";
	}
	// The form stays on the front through "pending", so its answers are kept
	// behind the turned badge.
	const isFormShown = createMemo(
		() => view().kind === "form" || view().kind === "pending"
	);

	return (
		<BadgePage
			front={
				<Show
					when={isFormShown()}
					fallback={
						<StatusFace view={view()} eventName={eventName()} />
					}
				>
					<RegisterFace
						eventName={eventName()}
						registration={registration}
					/>
				</Show>
			}
			back={
				<SentFace
					eventName={eventName()}
					email={registration.email()}
					onChange={registration.again}
				/>
			}
			isTurned={view().kind === "pending"}
			isOff={view().kind === "ended"}
			under={<StatusUnder view={view()} />}
		/>
	);
}
