import { Combobox } from "@j-os/design-system";
import { For } from "solid-js";

import { FRAMEWORKS } from "../../../demo/fixtures.ts";
import { defineDemo } from "../../../demo/types.ts";

const frameworks = FRAMEWORKS;

export const comboboxDemo = defineDemo({
	title: "Combobox",
	render: (props) => (
		<Combobox.Root
			label={props.label}
			placeholder={props.placeholder}
			helperText={props.helperText}
			errorText={props.errorText}
			allowClearing={props.allowClearing}
			positioning={{ sameWidth: props.sameWidth }}
			multiple={props.multiple}
			invalid={props.invalid}
			required={props.required}
			disabled={props.disabled}
		>
			<For each={frameworks}>
				{(framework) => (
					<Combobox.Option value={framework.value}>
						<Combobox.OptionText>
							{framework.name}
						</Combobox.OptionText>
						<Combobox.OptionDescription>
							{framework.note}
						</Combobox.OptionDescription>
					</Combobox.Option>
				)}
			</For>
			<Combobox.Empty>{props.emptyText}</Combobox.Empty>
		</Combobox.Root>
	),
	controls: {
		label: { type: "text", default: "Framework" },
		placeholder: { type: "text", default: "Pick one" },
		helperText: { type: "text", default: "Type to filter, or pick one." },
		errorText: { type: "text", default: "Selection required." },
		emptyText: { type: "text", default: "No framework matches" },
		allowClearing: { type: "boolean", default: true },
		sameWidth: { type: "boolean", default: true },
		multiple: { type: "boolean", default: false },
		invalid: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
	},
	presets: {
		Multiple: { multiple: true },
		Error: { invalid: true },
		Disabled: { disabled: true },
	},
});
