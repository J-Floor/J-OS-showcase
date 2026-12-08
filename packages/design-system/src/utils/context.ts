import { invariant } from "@j-os/result";
import { useContext, type Context } from "solid-js";

/** A compound part's context, or a throw naming `part` and the `root` it
 *  must sit inside. */
export function useRequiredContext<Value>(
	context: Context<Value | undefined>,
	part: string,
	root: string
): Value {
	const value = useContext(context);
	invariant(value !== undefined, `${part} must sit inside ${root}.`);
	return value;
}
