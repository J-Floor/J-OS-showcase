/* oxlint-disable max-lines -- the sign-in page is one cohesive module: its machine card, its limits and its screens read together */
import {
	Badge,
	Card,
	Chip,
	Dialog,
	Icon,
	InlineCode,
	PropertyRow,
	Status,
} from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import { ResultAsync } from "neverthrow";
import {
	createMemo,
	createResource,
	For,
	Match,
	Show,
	Switch,
	untrack,
	type JSX,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import { CLI_LOGIN_PATHS } from "../../../convex/lib/cliLoginPaths.ts";
import { countryName } from "../../shared/countryName.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { LoadingScreen } from "../../shared/LoadingScreen.tsx";

import { celebrateOnApproval } from "./approvalCelebration.ts";
import { LOAD_FAILED_NEXT, LOAD_FAILED_TITLE } from "./cliCopy.ts";
import { CliDialog } from "./CliDialog.tsx";
import { CLI_ICONS, CliEndState } from "./CliEndState.tsx";
import styles from "./CliLoginPage.module.scss";
import { CliRoute } from "./CliRoute.tsx";
import { clockTime, secondsSince, useNow } from "./clock.ts";
import { compareCountries } from "./countryCheck.ts";
import { useDecision, type Choice, type Decision } from "./decision.ts";
import { DecisionActions } from "./DecisionActions.tsx";

type Page = Awaited<FunctionReturnType<typeof api.cli.login.forPage>>;
type LivePage = Extract<NonNullable<Page>, { createdAt: number }>;

/** What a decision can be answered with: the server's state after the call. */
type Answer = Page["state"];
export type LoginDecision = Decision<Answer>;

type LoginScreen =
	| "loading"
	| "error"
	| "pending"
	| "approved"
	| "denied"
	| "expired"
	| "used"
	| "notFound";

/** The screen for each state the page reads. */
const SCREEN_FOR_ANSWER: Record<Answer, LoginScreen> = {
	pending: "pending",
	approved: "approved",
	expired: "expired",
	used: "used",
	denied: "denied",
	unknown: "notFound",
};

/** A page with a request to show: the server sends the times only then. */
function livePageOf(page: Page | undefined): LivePage | undefined {
	return page !== undefined && page.createdAt !== null ? page : undefined;
}

/** The screen to show. A server answer to a decision wins; otherwise the page
 *  decides, and the clock reaches Expired at the expiry without waiting for the
 *  server to notice. */
export function loginScreenOf(
	page: Page | undefined,
	decision: LoginDecision,
	now: number
): LoginScreen {
	if (decision.kind === "answered") {
		return decision.state === null
			? "notFound"
			: SCREEN_FOR_ANSWER[decision.state];
	}
	if (page === undefined) return "loading";
	const screen = SCREEN_FOR_ANSWER[page.state];
	return screen === "pending" &&
		page.expiresAt !== null &&
		now >= page.expiresAt
		? "expired"
		: screen;
}

const HEADING = "Sign in a CLI as you?";
const MACHINE_LABEL = "Machine asking";
const DIFFERENT_COUNTRY = "Different country";
const COUNTRY_UNKNOWN = "Country unknown";
const MACHINE_PLACE_UNKNOWN =
	"We could not tell where this machine is. Approve only if you started it.";
const WHEREAMI_TIMEOUT_MS = 5_000;
const ENDS_TEXT = "After 30 days unused, or when you end it";
const STILL_NEED_YOU = [
	"Deletes",
	"Member emails and pushes",
	"Access changes",
];
const CANNOT_ITEMS = [
	{ icon: "door_front", label: "Door" },
	{ icon: "wifi", label: "Wi-Fi" },
];
const ALLOWED_TEXT = "Act as you on board work";

async function fetchViewerCountry(): Promise<string | null> {
	const base = import.meta.env.VITE_CONVEX_SITE_URL as string;
	const response = await ResultAsync.fromPromise(
		fetch(`${base}${CLI_LOGIN_PATHS.whereami}`, {
			cache: "no-store",
			signal: AbortSignal.timeout(WHEREAMI_TIMEOUT_MS),
		}),
		() => null
	);
	if (response.isErr() || !response.value.ok) return null;
	const body = await ResultAsync.fromPromise<unknown, null>(
		response.value.json(),
		() => null
	);
	if (body.isErr()) return null;
	const { country } = body.value as { country?: unknown };
	return typeof country === "string" ? country : null;
}

/** The two countries the comparison line reads: the machine's, and the viewer's
 *  (undefined while the viewer's is still loading). */
type Countries = { machine: string | null; viewer: string | null | undefined };

/** The line about the countries: unknown for the machine, or different from the
 *  viewer's. Shown only when the comparison asks for it. */
function CountryWarnings(props: {
	comparison: ReturnType<typeof compareCountries>;
	viewerPlace: string;
	machinePlace: string;
}) {
	return (
		<>
			<Show when={props.comparison === "machineUnknown"}>
				<Status status="warning">
					<p class={styles.viewer}>{MACHINE_PLACE_UNKNOWN}</p>
				</Status>
			</Show>
			<Show when={props.comparison === "different"}>
				<Status status="warning">
					<p class={styles.viewer}>
						{`You are in ${props.viewerPlace}. The machine is in ${props.machinePlace}.`}
						<Badge status="warning">{DIFFERENT_COUNTRY}</Badge>
					</p>
				</Status>
			</Show>
		</>
	);
}

/** The line at the foot of the machine card: approve only what the CLI started. */
function ApproveNote(props: { hostname: string }) {
	return (
		<p class={styles.note}>
			<Icon class={styles.noteIcon}>info</Icon>
			<span>
				Approve only if you just ran{" "}
				<InlineCode>jfloor login</InlineCode> on{" "}
				<InlineCode>
					<bdi>{props.hostname}</bdi>
				</InlineCode>
				.
			</span>
		</p>
	);
}

/** The machine's network line: its network name, then its place. The name and its separator show only when
 *  the machine has a network name. */
function NetworkRow(props: {
	network: string | null | undefined;
	place: string;
}) {
	return (
		<PropertyRow icon="public" label="Network">
			<InlineCode>
				<Show when={(props.network ?? "") !== ""}>
					<bdi>{props.network ?? ""}</bdi>{" "}
					<span class={styles.separator}>·</span>{" "}
				</Show>
				<Show
					when={props.place !== ""}
					fallback={
						<span class={styles.muted}>{COUNTRY_UNKNOWN}</span>
					}
				>
					<bdi>{props.place}</bdi>
				</Show>
			</InlineCode>
		</PropertyRow>
	);
}

/** The machine card: what the CLI sent and where it came from, as labelled
 *  rows. A line about the viewer shows only when both countries are known and
 *  differ. `countries` is read through an accessor, so the page can freeze it. */
function MachineCard(props: {
	page: LivePage;
	now: number;
	countries: () => Countries;
}) {
	function startedAt(): number {
		return props.page.createdAt;
	}
	function place(): string {
		const { country } = props.page;
		return typeof country === "string" ? countryName(country) : "";
	}
	function viewerPlace(): string {
		const { viewer } = props.countries();
		return typeof viewer === "string" ? countryName(viewer) : "";
	}
	function comparison() {
		const { machine, viewer } = props.countries();
		return compareCountries(
			machine,
			viewer,
			(props.page.network ?? "") !== ""
		);
	}
	return (
		<Card.Root class={styles.card}>
			<Card.Title>{MACHINE_LABEL}</Card.Title>
			<Card.Body>
				<PropertyRow icon="devices" label="Machine">
					<InlineCode>
						<bdi>{props.page.hostname}</bdi>
					</InlineCode>
				</PropertyRow>
				<Show
					when={(props.page.network ?? "") !== "" || place() !== ""}
				>
					<NetworkRow network={props.page.network} place={place()} />
				</Show>
				<Show when={props.page.ip}>
					{(ip) => (
						<PropertyRow icon="tag" label="Address">
							<InlineCode>
								<bdi>{ip()}</bdi>
							</InlineCode>
						</PropertyRow>
					)}
				</Show>
				<PropertyRow icon="schedule" label="Started">
					<InlineCode>
						{clockTime(startedAt())}{" "}
						<span class={styles.separator}>·</span>{" "}
						<span class={styles.muted}>
							{`${String(secondsSince(startedAt(), props.now))} s ago`}
						</span>
					</InlineCode>
				</PropertyRow>
			</Card.Body>
			<CountryWarnings
				comparison={comparison()}
				viewerPlace={viewerPlace()}
				machinePlace={place()}
			/>
			<ApproveNote hostname={props.page.hostname} />
		</Card.Root>
	);
}

/** What the CLI may do, what it cannot, what still asks, and how long it lasts. */
function Limits() {
	return (
		<Card.Root class={styles.card}>
			<Card.Title>This CLI</Card.Title>
			<Card.Body>
				<PropertyRow icon={CLI_ICONS.can} label="Can">
					{ALLOWED_TEXT}
				</PropertyRow>
				<PropertyRow icon={CLI_ICONS.cannot} label="Cannot">
					<div class={styles.chips}>
						<For each={CANNOT_ITEMS}>
							{(item) => (
								<Chip class={styles.chip}>
									<Icon>{item.icon}</Icon>
									{item.label}
								</Chip>
							)}
						</For>
					</div>
				</PropertyRow>
				<PropertyRow icon="approval" label="Will still need you">
					<div class={styles.chips}>
						<For each={STILL_NEED_YOU}>
							{(item) => <Chip class={styles.chip}>{item}</Chip>}
						</For>
					</div>
				</PropertyRow>
				<PropertyRow icon="horizontal_align_right" label="Ends">
					{ENDS_TEXT}
				</PropertyRow>
			</Card.Body>
		</Card.Root>
	);
}

function Pending(props: {
	page: LivePage;
	now: number;
	countries: () => Countries;
	decision: LoginDecision;
	onPress: (choice: Choice) => void;
}) {
	return (
		<>
			<Dialog.Body>
				<MachineCard
					page={props.page}
					now={props.now}
					countries={props.countries}
				/>
				<Limits />
			</Dialog.Body>
			<Dialog.Footer>
				<DecisionActions
					decision={props.decision}
					approveLabel="Approve"
					onPress={props.onPress}
				/>
			</Dialog.Footer>
		</>
	);
}

/** The screen for every state that is not a pending request. Each end state
 *  is an EmptyState: an icon, a title and the next step. */
function Outcome(props: { screen: LoginScreen }) {
	return (
		<Dialog.Body>
			<Switch fallback={<LoadingScreen />}>
				<Match when={props.screen === "error"}>
					<CliEndState
						status="error"
						icon={CLI_ICONS.loadFailed}
						title={LOAD_FAILED_TITLE}
						next={LOAD_FAILED_NEXT}
					/>
				</Match>
				<Match when={props.screen === "approved"}>
					<CliEndState
						status="success"
						icon={CLI_ICONS.signedIn}
						title="Signed in"
						next="Go back to your terminal."
					/>
				</Match>
				<Match when={props.screen === "denied"}>
					<CliEndState
						status="neutral"
						icon={CLI_ICONS.denied}
						title="Denied"
						next="The CLI was not signed in. You can close this page."
					/>
				</Match>
				<Match when={props.screen === "expired"}>
					<CliEndState
						status="warning"
						icon={CLI_ICONS.expired}
						title="Expired"
						next={
							<>
								This link timed out. Run{" "}
								<InlineCode>jfloor login</InlineCode> again for
								a new one.
							</>
						}
					/>
				</Match>
				<Match when={props.screen === "used"}>
					<CliEndState
						status="neutral"
						icon={CLI_ICONS.used}
						title="Code already used"
						next={
							<>
								Run <InlineCode>jfloor login</InlineCode> again
								in your terminal for a new link.
							</>
						}
					/>
				</Match>
				<Match when={props.screen === "notFound"}>
					<CliEndState
						status="neutral"
						icon={CLI_ICONS.notFound}
						title="Page not found."
						next="Check the link your CLI printed, or run jfloor login again in your terminal."
					/>
				</Match>
			</Switch>
		</Dialog.Body>
	);
}

function Login(props: { code: string }) {
	const page = useQuery(api.cli.login.forPage, () => ({ code: props.code }));
	const decide = useMutation(api.cli.login.decide);
	const now = useNow();
	const [viewer] = createResource(fetchViewerCountry);
	const { decision, press } = useDecision<Answer>(async (choice) => {
		const outcome = await decide.mutateAsync({
			code: props.code,
			decision: choice,
		});
		return outcome.state;
	});
	celebrateOnApproval(decision);

	function countriesNow(): Countries {
		return {
			machine: livePageOf(page.data())?.country ?? null,
			viewer: viewer(),
		};
	}
	// Frozen at the first press: the comparison line never appears or changes
	// under Approve or Deny, even when RDAP or the whereami answer arrives late.
	const frozenCountries = createMemo<Countries | undefined>((frozen) => {
		if (frozen !== undefined || decision().kind === "open") return frozen;
		return untrack(countriesNow);
	});
	function countries(): Countries {
		return frozenCountries() ?? countriesNow();
	}

	function screen(): LoginScreen {
		if (page.error() && decision().kind !== "answered") return "error";
		return loginScreenOf(page.data(), decision(), now());
	}
	function pendingPage(): LivePage | undefined {
		return screen() === "pending" ? livePageOf(page.data()) : undefined;
	}
	return (
		<CliDialog
			label={HEADING}
			title={pendingPage() === undefined ? undefined : HEADING}
		>
			<Show
				when={pendingPage()}
				fallback={<Outcome screen={screen()} />}
				keyed
			>
				{(current) => (
					<Pending
						page={current}
						now={now()}
						countries={countries}
						decision={decision()}
						onPress={(choice) => void press(choice)}
					/>
				)}
			</Show>
		</CliDialog>
	);
}

/** `/cli/login?code=...` (the link the CLI prints) opens the sign-in over the
 *  page on screen. `value` is the sign-in code; the host owns `open` and `onClose`.
 *  `noAccess` is shown in the dialog for a member without the CLI permission. */
export function CliLoginPageRoute(props: {
	value: string | undefined;
	open: boolean;
	onClose: () => void;
	onExited: () => void;
	noAccess: JSX.Element;
}) {
	return (
		<CliRoute
			value={props.value}
			open={props.open}
			onClose={props.onClose}
			onExited={props.onExited}
			noAccess={props.noAccess}
		>
			{(code) => <Login code={code} />}
		</CliRoute>
	);
}
