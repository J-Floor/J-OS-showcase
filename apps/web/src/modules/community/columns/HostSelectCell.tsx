import { useMutation } from "convex-solidjs";
import type { Result } from "neverthrow";
import { Show, createSignal, type JSX } from "solid-js";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { PersonRow } from "../../../../convex/people.ts";
import { type ClientError, call } from "../../../lib/call.ts";
import { createActionError } from "../../../shared/createActionError.ts";
import { InlineError } from "../../../shared/InlineError.tsx";

import { HostSelect } from "./HostSelect.tsx";
import styles from "./HostSelectCell.module.scss";

/**
 * "Hosted by" cell: a host picker (not free text), on rows the backend lets take
 * a host (`canSetHost`). Commits the chosen host's id to `people.setHost`. An
 * imported guest whose host hasn't been resolved yet shows the legacy name as a
 * re-pick hint.
 *
 * Until you engage with it, this renders as plain text. A `Select` is the most
 * expensive component in the design system — an Ark machine, a collection, a
 * portal and a listbox each — and the Guests tab has one per row. Mounting them
 * all so that one might be used froze the console for seconds; mounting on
 * first interaction costs a frame, on the single row being edited.
 *
 * A click opens the picker straight away, so swapping the control in stays
 * invisible and does not cost the board a second click. Keyboard users swap it
 * in with Enter or Space — NOT by focusing it. Swapping on focus unmounts the
 * very node that has focus, so tabbing across the table could drop the caret
 * entirely, and it would leave a trail of mounted selects behind anyone simply
 * passing through.
 */
export function HostSelectCell(props: { row: PersonRow }): JSX.Element {
	const setHost = useMutation(api.people.setHost);
	const [engaged, setEngaged] = createSignal(false);
	const { error, trackResult, clear } = createActionError();

	function engage(): void {
		clear();
		setEngaged(true);
	}

	async function commitHost(
		value: Id<"people"> | null
	): Promise<Result<unknown, ClientError>> {
		const result = await trackResult(
			call(
				setHost.mutateAsync({ id: props.row._id, hostedById: value }),
				"Could not change the host."
			)
		);
		// Back to the plain cell, which shows the host the server still has.
		if (result.isErr()) setEngaged(false);
		return result;
	}

	return (
		<Show
			when={props.row.canSetHost}
			fallback={
				<span class={styles.readOnly}>{props.row.hostName ?? "—"}</span>
			}
		>
			<>
				<Show
					when={engaged()}
					fallback={
						// oxlint-disable-next-line react/forbid-elements -- a full-width cell placeholder that opens the picker on Enter and Space; Button would add its own padding and look
						<button
							type="button"
							class={styles.placeholder}
							onKeyDown={(event) => {
								if (event.key !== "Enter" && event.key !== " ")
									return;
								event.preventDefault();
								engage();
							}}
							onClick={() => {
								engage();
							}}
						>
							<Show
								when={props.row.hostName}
								keyed
								fallback={
									<span class={styles.empty}>
										Pick a host
									</span>
								}
							>
								{(name) => <span>{name}</span>}
							</Show>
						</button>
					}
				>
					<HostSelect
						// Opened either way: both routes here are deliberate (a click,
						// or Enter/Space), so there is no case where the picker should
						// appear already mounted but closed.
						defaultOpen
						value={props.row.hostedById}
						legacyHost={props.row.hostedBy}
						onCommit={commitHost}
					/>
				</Show>
				<InlineError message={error()} />
			</>
		</Show>
	);
}
