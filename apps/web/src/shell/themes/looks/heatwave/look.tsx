import type { JSX } from "solid-js";

import type { Look, Stage } from "../../engine/look.ts";
import { Sun } from "../skies/Sun.tsx";

function Sky(props: { stage: Stage }): JSX.Element {
	return <Sun stage={props.stage} isHot />;
}

export const heatwave = { sky: Sky } satisfies Look;
