import { Select, SingleSelect } from "@j-os/design-system";
import { err, type Result } from "neverthrow";
import { createSignal, For } from "solid-js";

import { FRAMEWORKS } from "../../../demo/fixtures.ts";
import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
} from "../../../demo/types.ts";

const VALUES = FRAMEWORKS.map((framework) => framework.value);

/** Shows the pick the field holds: it moves only when a save goes through. */
function CommitTrackingSelect(props: {
	label: string;
	placeholder: string;
	helperText: string;
	allowClearing: boolean;
	required: boolean;
	refuseSaves: boolean;
	disabled: boolean;
}) {
	const [committed, setCommitted] = createSignal<string | null>("solid");
	function save(
		value: string | null
	): Result<unknown, { message: string }> | undefined {
		if (props.refuseSaves) {
			return err({ message: "Refused." });
		}
		setCommitted(value);
		return undefined;
	}
	return (
		<SingleSelect
			label={props.label}
			placeholder={props.placeholder}
			helperText={`${props.helperText} Last commit: ${committed() ?? "cleared"}`}
			value={committed()}
			values={VALUES}
			allowClearing={props.allowClearing}
			required={props.required}
			onCommit={save}
			{...disabling(props.disabled, DEMO_DISABLED_REASON)}
		>
			<For each={FRAMEWORKS}>
				{(framework) => (
					<Select.Option
						value={framework.value}
						disabled={framework.disabled}
					>
						{framework.name}
					</Select.Option>
				)}
			</For>
		</SingleSelect>
	);
}

export const singleSelectDemo = defineDemo({
	title: "SingleSelect",
	render: (props) => (
		<CommitTrackingSelect
			label={props.label}
			placeholder={props.placeholder}
			helperText={props.helperText}
			allowClearing={props.allowClearing}
			required={props.required}
			refuseSaves={props.refuseSaves}
			disabled={props.disabled}
		/>
	),
	controls: {
		label: { type: "text", default: "Framework" },
		placeholder: { type: "text", default: "Pick one" },
		helperText: { type: "text", default: "Each pick commits at once." },
		allowClearing: { type: "boolean", default: true },
		required: { type: "boolean", default: false },
		refuseSaves: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
	},
	presets: {
		Clearable: { allowClearing: true },
		Required: { required: true, allowClearing: false },
		"Refused save": { refuseSaves: true },
	},
});
