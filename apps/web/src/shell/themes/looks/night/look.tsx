import type { JSX } from "solid-js";

import type { Look, Stage } from "../../engine/look.ts";
import { Moon } from "../skies/Moon.tsx";
import { Stars } from "../skies/Stars.tsx";

function Sky(props: { stage: Stage }): JSX.Element {
	return (
		<>
			<Stars />
			<Moon stage={props.stage} />
		</>
	);
}

export const night = { sky: Sky } satisfies Look;
