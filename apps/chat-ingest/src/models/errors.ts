import { messageOf, type UnexpectedError } from "../errors.ts";

/** Why a model call failed. Messages name the service and a status, code or reason only: bodies and output may hold chat text. */
export type ModelError =
	| { kind: "request"; service: string; message: string }
	| { kind: "ollama-status"; status: number }
	| { kind: "systemone-status"; status: number; reason: string }
	| { kind: "sidecar-empty-command" }
	| { kind: "sidecar-timeout"; op: string }
	| { kind: "sidecar-failed"; op: string; code: string }
	| { kind: "sidecar-exit"; op: string; code: number | null }
	| { kind: "sidecar-invalid-json"; op: string }
	| UnexpectedError;

/** The fetch itself failed (network, timeout). */
export function requestError(service: string, cause: unknown): ModelError {
	return { kind: "request", service, message: messageOf(cause) };
}

export function describeModelError(error: ModelError): string {
	switch (error.kind) {
		case "unexpected":
		case "request":
			return error.message;
		case "ollama-status":
			return `ollama chat ${error.status}`;
		case "systemone-status":
			return `systemone ${error.status}: ${error.reason}`;
		case "sidecar-empty-command":
			return "sidecar command is empty";
		case "sidecar-timeout":
			return `sidecar ${error.op} timed out`;
		case "sidecar-failed":
			return `sidecar ${error.op} failed: ${error.code}`;
		case "sidecar-exit":
			return `sidecar ${error.op} exited ${error.code}`;
		case "sidecar-invalid-json":
			return `sidecar ${error.op} returned invalid JSON`;
	}
}
