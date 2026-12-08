import { Button, createToaster, Toast } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

const toaster = createToaster();

export const toastDemo = defineDemo({
	title: "Toast",
	render: (props) => (
		<>
			<Button
				onClick={() => {
					toaster.create({ type: "error", title: props.title });
				}}
			>
				Error toast
			</Button>
			<Button
				variant="secondary"
				onClick={() => {
					toaster.create({ type: "success", title: props.title });
				}}
			>
				Success toast
			</Button>
			<Button
				variant="tertiary"
				onClick={() => {
					toaster.create({
						type: "info",
						title: props.title,
						description: props.description,
					});
				}}
			>
				Info toast
			</Button>
			<Toast toaster={toaster} />
		</>
	),
	controls: {
		title: { type: "text", default: "Could not save the note." },
		description: { type: "text", default: "Check your connection." },
	},
});
