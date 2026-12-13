import { EXIT_FAILED, EXIT_NETWORK } from "./exitCodes.ts";

/** A match a name could mean: its id and the label the app shows. */
type Candidate = { id: string; label: string };

type CliErrorOptions = {
	code?: string;
	retryable?: boolean;
	next?: string[];
	candidates?: Candidate[];
};

const DEFAULT_CODE = "CliError";
const NETWORK_CODE = "NetworkUnreachable";
/** The manifest the server sent is not one the CLI can use, or names a reserved flag. */
export const MANIFEST_INVALID_CODE = "ManifestInvalid";

export class CliError extends Error {
	readonly exitCode: number;
	readonly code: string;
	readonly retryable: boolean;
	/** The `next:` items to print instead of the default for this failure, when set. */
	readonly next: string[] | undefined;
	/** The matches a name could mean, listed under the message, when set. */
	readonly candidates: Candidate[] | undefined;

	constructor(
		message: string,
		exitCode: number,
		options: CliErrorOptions = {}
	) {
		super(message);
		this.name = "CliError";
		this.exitCode = exitCode;
		this.code = options.code ?? DEFAULT_CODE;
		this.retryable = options.retryable ?? false;
		this.next = options.next;
		this.candidates = options.candidates;
	}
}

/** The code of a call the CLI refused before it ran: bad words, flags or values. */
const USAGE_INVALID_CODE = "UsageInvalid";

export function usageError(
	message: string,
	code = USAGE_INVALID_CODE
): CliError {
	return new CliError(message, EXIT_FAILED, { code });
}

export function describe(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

export function networkError(cause: unknown): CliError {
	return new CliError(
		`Cannot reach J-OS (${describe(cause)}). Check your connection and retry.`,
		EXIT_NETWORK,
		{ code: NETWORK_CODE, retryable: true }
	);
}
