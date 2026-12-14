import { invariant } from "@j-os/result";
import { createContext, useContext } from "solid-js";

/** The CLI overlay a screen sits in: whether it is shown, and the close the
 *  overlay's own close control asks for (the host clears its query parameter). */
type CliOverlay = {
	open: () => boolean;
	close: () => void;
	/** Called once the overlay has closed and its exit has played out. */
	exited: () => void;
};

export const CliOverlayContext = createContext<CliOverlay>();

/** The overlay above this screen. Only a `CliRoute` provides one. */
export function useCliOverlay(): CliOverlay {
	const overlay = useContext(CliOverlayContext);
	invariant(
		overlay !== undefined,
		"useCliOverlay: no CliRoute above this screen"
	);
	return overlay;
}
