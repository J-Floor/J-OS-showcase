import { Icon, Select } from "@j-os/design-system";
import { For, Show } from "solid-js";

import { FRAMEWORKS } from "../../../demo/fixtures.ts";
import {
	DEMO_DISABLED_REASON,
	defineDemo,
	disabling,
} from "../../../demo/types.ts";

const frameworks = FRAMEWORKS.map((framework) =>
	framework.value === "svelte" ? { ...framework, disabled: true } : framework
);

const ROSTER_NAME = "1,000 options";
const roster = Array.from({ length: 1000 }, (_, index) => ({
	value: `option-${String(index)}`,
	label: `Option ${String(index + 1)}`,
}));

export const selectDemo = defineDemo({
	title: "Select",
	render: (props) => (
		// `virtualize` is read once, when the Root mounts: flipping it remounts the Root.
		<For each={[props.virtualize]}>
			{() => (
				<Select.Root
					label={props.label}
					placeholder={props.placeholder}
					helperText={props.helperText}
					errorText={props.errorText}
					allowClearing={props.allowClearing}
					multiple={props.multiple}
					positioning={{ sameWidth: props.sameWidth }}
					invalid={props.invalid}
					required={props.required}
					{...disabling(props.disabled, DEMO_DISABLED_REASON)}
					virtualize={props.virtualize}
				>
					<Show
						when={props.roster === ROSTER_NAME}
						fallback={
							<For each={frameworks}>
								{(framework) => (
									<Show
										when={props.rich}
										fallback={
											<Select.Option
												value={framework.value}
												disabled={framework.disabled}
											>
												{framework.name}
											</Select.Option>
										}
									>
										<Select.Option
											value={framework.value}
											disabled={framework.disabled}
										>
											<Icon>code</Icon>
											<Select.OptionText>
												{framework.name}
											</Select.OptionText>
											<Select.OptionDescription>
												{framework.note}
											</Select.OptionDescription>
										</Select.Option>
									</Show>
								)}
							</For>
						}
					>
						<For each={roster}>
							{(option) => (
								<Select.Option value={option.value}>
									{option.label}
								</Select.Option>
							)}
						</For>
					</Show>
				</Select.Root>
			)}
		</For>
	),
	controls: {
		label: { type: "text", default: "Framework" },
		placeholder: { type: "text", default: "Pick one" },
		helperText: { type: "text", default: "Choose your stack." },
		errorText: { type: "text", default: "Selection required." },
		allowClearing: { type: "boolean", default: true },
		multiple: { type: "boolean", default: false },
		rich: { type: "boolean", default: false },
		sameWidth: { type: "boolean", default: true },
		invalid: { type: "boolean", default: false },
		required: { type: "boolean", default: false },
		disabled: { type: "boolean", default: false },
		virtualize: { type: "boolean", default: false },
		roster: {
			type: "select",
			options: ["Frameworks", ROSTER_NAME],
			default: "Frameworks",
		},
	},
	presets: {
		Multiple: { multiple: true },
		"Rich options": { rich: true },
		Error: { invalid: true },
		Disabled: { disabled: true },
		"Virtualised: 1,000 options": {
			roster: ROSTER_NAME,
			virtualize: true,
		},
	},
});
