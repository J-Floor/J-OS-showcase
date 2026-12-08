import { Button, Dialog, Input } from "@j-os/design-system";
import { type ComponentProps, createSignal } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const dialogDemo = defineDemo({
	title: "Dialog",
	render: (props) => {
		const [open, setOpen] = createSignal(false);
		return (
			<Dialog.Root
				open={open()}
				onOpenChange={setOpen}
				morphId={props.morph ? undefined : false}
			>
				<Dialog.Trigger
					asChild={(triggerProps) => (
						<Button triggerProps={triggerProps()}>
							Open dialog
						</Button>
					)}
				/>
				{/* The bottom placement is a phone sheet: full width on the
				    bottom edge, closing on a swipe down. The content is built
				    for each opening and kept while it morphs closed: type in
				    the field, close, reopen, and it is empty again. */}
				<Dialog.Content
					placement={
						props.placement as ComponentProps<
							typeof Dialog.Content
						>["placement"]
					}
					flush={props.flush}
				>
					<Dialog.Header>
						<Dialog.Title>{props.title}</Dialog.Title>
						<Dialog.Description>
							{props.description}
						</Dialog.Description>
					</Dialog.Header>
					<Dialog.Body>
						<Input label="Type the project name to confirm" />
					</Dialog.Body>
					<Dialog.Footer>
						<Dialog.Cancel />
						<Dialog.CloseTrigger
							asChild={(closeProps) => (
								<Button triggerProps={closeProps()}>
									Confirm
								</Button>
							)}
						/>
					</Dialog.Footer>
				</Dialog.Content>
			</Dialog.Root>
		);
	},
	controls: {
		morph: { type: "boolean", default: true },
		flush: { type: "boolean", default: false },
		placement: {
			type: "select",
			options: ["center", "bottom"],
			default: "center",
		},
		title: { type: "text", default: "Delete project?" },
		description: {
			type: "text",
			default:
				"This permanently removes the project and all its data. This cannot be undone.",
		},
	},
});
