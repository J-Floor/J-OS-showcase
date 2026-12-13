import { APPROVAL_BATCH_MAX } from "../constants.ts";

export type CliError =
	| { type: "CliNotExposed" }
	| { type: "CliApprovalRequired" }
	| { type: "CliApprovalMismatch" }
	| { type: "CliApprovalExpired" }
	| { type: "CliBatchInvalid" }
	| { type: "CliSessionNotFound" };

export const cliMessages: Record<CliError["type"], string> = {
	CliNotExposed: "This action is not available to the command-line client.",
	CliApprovalRequired: "This action needs a board member's approval first.",
	CliApprovalMismatch: "The approval does not match this action.",
	CliApprovalExpired: "The approval has expired. Ask for a new one.",
	CliBatchInvalid: `Send between 1 and ${String(APPROVAL_BATCH_MAX)} calls in one approval request.`,
	CliSessionNotFound: "That CLI session no longer exists.",
};
