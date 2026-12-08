import { MultiSelect, Select } from "@j-os/design-system";
import { err, type Result } from "neverthrow";
import { createSignal, For } from "solid-js";

import { FRAMEWORKS } from "../../../demo/fixtures.ts";
import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
} from "../../../demo/types.ts";

const VALUES = FRAMEWORKS.map((framework) => framework.value);

/** Shows the picks the field holds: they move only when a save goes through. */
function CommitTrackingMultiSelect(props: {
	label: string;
	helperText: string;
	refuseSaves: boolean;
	disabled: boolean;
}) {
	const [committed, setCommitted] = createSignal<readonly string[]>([
		"solid",
	]);
	function save(
		value: readonly string[]
	): Result<unknown, { message: string }> | undefined {
		if (props.refuseSaves) {
			return err({ message: "Refused." });
		}
		setCommitted(value);
		return undefined;
	}
	return (
		<MultiSelect
			label={props.label}
			helperText={`${props.helperText} Last commit: ${committed().join(", ") || "none"}`}
			value={committed()}
			values={VALUES}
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
		</MultiSelect>
	);
}

export const multiSelectDemo = defineDemo({
	title: "MultiSelect",
	render: (props) => (
		<CommitTrackingMultiSelect
			label={props.label}
			helperText={props.helperText}
			refuseSaves={props.refuseSaves}
			disabled={props.disabled}
		/>
	),
	controls: {
		label: { type: "text", default: "Frameworks" },
		helperText: {
			type: "text",
			default: "The picks commit when the list closes.",
		},
		refuseSaves: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
	},
	presets: {
		"Refused save": { refuseSaves: true },
	},
});
