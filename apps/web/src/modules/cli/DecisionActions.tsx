import { Button } from "@j-os/design-system";

import { InlineError } from "../../shared/InlineError.tsx";

import { SENDING_REASON } from "./cliCopy.ts";
import type { Choice, Decision } from "./decision.ts";
import styles from "./DecisionActions.module.scss";

/** The Deny and Approve buttons under a CLI request, with the error from a
 *  failed send above them. Both buttons wait while a decision is sending. */
export function DecisionActions(props: {
	decision: Decision<unknown>;
	approveLabel: string;
	/** The deny button's label; a batch reads "Deny all". */
	denyLabel?: string | undefined;
	onPress: (choice: Choice) => void;
}) {
	function isSending(): boolean {
		return props.decision.kind === "sending";
	}
	return (
		<>
			<InlineError
				message={
					props.decision.kind === "failed"
						? props.decision.message
						: undefined
				}
			/>
			<div class={styles.actions}>
				<Button
					variant="secondary"
					disabled={isSending()}
					disabledReason={SENDING_REASON}
					onClick={() => {
						props.onPress("deny");
					}}
				>
					{props.denyLabel ?? "Deny"}
				</Button>
				<Button
					disabled={isSending()}
					disabledReason={SENDING_REASON}
					onClick={() => {
						props.onPress("approve");
					}}
				>
					{props.approveLabel}
				</Button>
			</div>
		</>
	);
}
