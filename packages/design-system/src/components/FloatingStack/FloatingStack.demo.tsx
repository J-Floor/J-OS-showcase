import { defineDemo } from "../../../demo/types.ts";
import { Button } from "../Button/Button.tsx";
import { FloatingToolbar } from "../FloatingToolbar/FloatingToolbar.tsx";

import "./FloatingStack.module.scss";
import styles from "./FloatingStack.demo.module.scss";
import { FloatingStack } from "./FloatingStack.tsx";

export const floatingStackDemo = defineDemo({
	title: "FloatingStack",
	render: (props) => (
		<div class={styles.box}>
			<FloatingStack>
				<Button variant="secondary">{props.pill}</Button>
				{/* On a phone the toolbar joins the stack, below the pill. */}
				<FloatingToolbar>
					<Button>{props.action}</Button>
				</FloatingToolbar>
			</FloatingStack>
		</div>
	),
	controls: {
		pill: { type: "text", default: "A prompt" },
		action: { type: "text", default: "Save" },
	},
});
