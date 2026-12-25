import type { JSX } from "solid-js";

import type { Look, Stage } from "../../engine/look.ts";
import { RAIN_FALL } from "../falls.ts";
import { Clouds } from "../skies/Clouds.tsx";

function Sky(props: { stage: Stage }): JSX.Element {
	return <Clouds stage={props.stage} isDark />;
}

export const rain = { sky: Sky, fall: RAIN_FALL } satisfies Look;
