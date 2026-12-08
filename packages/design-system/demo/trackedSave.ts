import { err, type Result } from "neverthrow";

/** A text demo's commit handler: the sent text shows at once, and the stored
 *  text moves only when the save goes through. */
export function trackedSave(options: {
	refuseSaves: boolean;
	onSent: (text: string) => void;
	onStored: (text: string) => void;
}): (next: string | null) => Result<unknown, { message: string }> | undefined {
	return (next) => {
		options.onSent(next ?? "empty");
		if (!options.refuseSaves) {
			options.onStored(next ?? "");
		}
		return options.refuseSaves ? err({ message: "Refused." }) : undefined;
	};
}
