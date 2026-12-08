import { SwapIconButton } from "@j-os/design-system";
import { createSignal } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

const SUCCESS_MS = 1500;

function SwapIconButtonDemo(props: {
	tooltipLabel: string;
	idleIcon: string;
	successIcon: string;
}) {
	const [success, setSuccess] = createSignal(false);
	function handleClick() {
		setSuccess(true);
		setTimeout(() => {
			setSuccess(false);
		}, SUCCESS_MS);
	}
	return (
		<SwapIconButton
			tooltipLabel={props.tooltipLabel}
			idleIcon={props.idleIcon}
			successIcon={props.successIcon}
			success={success()}
			onClick={handleClick}
		/>
	);
}

export const swapIconButtonDemo = defineDemo({
	title: "SwapIconButton",
	render: (props) => (
		<SwapIconButtonDemo
			tooltipLabel={props.tooltipLabel}
			idleIcon={props.idleIcon}
			successIcon={props.successIcon}
		/>
	),
	controls: {
		tooltipLabel: { type: "text", default: "Copy" },
		idleIcon: { type: "text", default: "content_copy" },
		successIcon: { type: "text", default: "check" },
	},
	presets: {
		Save: { tooltipLabel: "Save", idleIcon: "save", successIcon: "check" },
	},
});
