import { Button } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import {
	type Accessor,
	createMemo,
	createSignal,
	For,
	type JSX,
	Show,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import { SITE_TIMEZONE } from "../../../convex/lib/time.ts";
import { call } from "../../lib/call.ts";
import { type ConfirmOptions, useConfirm } from "../../shared/confirm.tsx";
import { countryName } from "../../shared/countryName.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { InlineError } from "../../shared/InlineError.tsx";
import { formatDateIn } from "../../shared/time.ts";

import styles from "./CliSessions.module.scss";

type CliSession = FunctionReturnType<typeof api.cli.sessions.mine>[number];

const EMPTY_COPY =
	"No CLI signed in. jfloor comes with the J-OS repo: in your clone, ask your coding agent to set up jfloor, or run bun install, then bun link in apps/cli. Then run jfloor login.";
const REVOKE_FAILED = "Could not end this session. Try again.";

/** What a row shows, formatted: the session's own fields, read for display. */
type SessionView = {
	hostname: string;
	place: string;
	lastUsed: string;
	ends: string;
};

function sessionView(session: CliSession): SessionView {
	const where = countryName(session.country ?? "");
	const place = [session.network, where]
		.filter((part) => part !== undefined && part !== "")
		.join(" · ");
	return {
		hostname: session.hostname,
		place,
		lastUsed: `last used ${formatDateIn(session.lastUsedAt, SITE_TIMEZONE)}`,
		ends: `ends ${formatDateIn(session.expiresAt, SITE_TIMEZONE)}`,
	};
}

function revokeConfirm(hostname: string): ConfirmOptions {
	return {
		title: `End the session on ${hostname}?`,
		message:
			"That CLI signs out at once. Sign it in again with jfloor login.",
		confirmLabel: "End session",
		tone: "danger",
	};
}

/** One session row. It takes the id and reads its view from the live list,
 *  so a refetch updates the row in place rather than remounting it. */
function CliSessionRow(props: {
	sessionId: string;
	view: Accessor<SessionView | undefined>;
	error: Accessor<string | undefined>;
	onRevoke: () => void;
}): JSX.Element {
	return (
		<li class={styles.row}>
			<div class={styles.details}>
				<p class={styles.host}>{props.view()?.hostname}</p>
				<p class={styles.meta}>{props.view()?.place}</p>
				<p class={styles.meta}>{props.view()?.lastUsed}</p>
				<p class={styles.meta}>{props.view()?.ends}</p>
			</div>
			<Button
				variant="secondary"
				aria-label={`Revoke ${props.view()?.hostname ?? ""}`}
				onClick={() => {
					props.onRevoke();
				}}
			>
				Revoke
			</Button>
			<InlineError message={props.error()} />
		</li>
	);
}

/** The caller's CLI sessions, each with a Revoke button that asks first.
 *  Loads only while the sheet is open. */
export function CliSessions(props: { open: Accessor<boolean> }): JSX.Element {
	const sessions = useQuery(
		api.cli.sessions.mine,
		() => ({}),
		() => ({ enabled: props.open() })
	);
	const revokeSession = useMutation(api.cli.sessions.revoke);
	const confirm = useConfirm();
	const [failure, setFailure] = createSignal<{
		sessionId: string;
		message: string;
	}>();

	const ids = createMemo(() =>
		(sessions.data() ?? []).map((session) => session.sessionId)
	);
	const views = createMemo(
		() =>
			new Map(
				(sessions.data() ?? []).map((session) => [
					session.sessionId,
					sessionView(session),
				])
			)
	);

	async function revoke(sessionId: string): Promise<void> {
		if (failure()?.sessionId === sessionId) setFailure(undefined);
		const hostname = views().get(sessionId)?.hostname ?? "this machine";
		const isConfirmed = await confirm(revokeConfirm(hostname));
		if (!isConfirmed) return;
		const result = await call(
			revokeSession.mutateAsync({ sessionId }),
			REVOKE_FAILED
		);
		if (result.isErr())
			setFailure({ sessionId, message: result.error.message });
	}

	return (
		<>
			<Show when={sessions.data()?.length === 0}>
				<p class={styles.empty}>{EMPTY_COPY}</p>
			</Show>
			<ul class={styles.list}>
				<For each={ids()}>
					{(sessionId) => (
						<CliSessionRow
							sessionId={sessionId}
							view={() => views().get(sessionId)}
							error={() => {
								const current = failure();
								return current?.sessionId === sessionId
									? current.message
									: undefined;
							}}
							onRevoke={() => {
								void revoke(sessionId);
							}}
						/>
					)}
				</For>
			</ul>
		</>
	);
}
