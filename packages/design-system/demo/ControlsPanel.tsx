import { For, Match, Switch, type JSX } from "solid-js";

import { Checkbox, Input, NumberInput, Select } from "@j-os/design-system";

import styles from "./playground.module.scss";
import type { Control, Demo } from "./types.ts";

type SelectControl = Extract<Control, { type: "select" }>;
type ControlValue = string | number | boolean;

function ControlWidget(props: {
	name: string;
	control: Control;
	value: ControlValue;
	onChange: (value: ControlValue) => void;
}): JSX.Element {
	function selectControl(): SelectControl | undefined {
		return props.control.type === "select" ? props.control : undefined;
	}
	return (
		<Switch>
			<Match when={props.control.type === "text"}>
				<Input
					label={props.name}
					value={String(props.value)}
					onValueChange={(event) => {
						props.onChange(event.currentTarget.value);
					}}
				/>
			</Match>
			<Match when={props.control.type === "number"}>
				<NumberInput
					label={props.name}
					value={String(props.value)}
					onValueChange={(details) => {
						props.onChange(details.valueAsNumber);
					}}
				/>
			</Match>
			<Match when={props.control.type === "boolean"}>
				<Checkbox
					checked={Boolean(props.value)}
					onCheckedChange={(details) => {
						props.onChange(details.checked === true);
					}}
				>
					{props.name}
				</Checkbox>
			</Match>
			<Match when={selectControl()}>
				{(control) => (
					<Select.Root
						label={props.name}
						positioning={{ sameWidth: true }}
						value={[String(props.value)]}
						onValueChange={(details) => {
							props.onChange(details.value[0]);
						}}
					>
						<For each={control().options}>
							{(option) => (
								<Select.Option value={option}>
									{option}
								</Select.Option>
							)}
						</For>
					</Select.Root>
				)}
			</Match>
		</Switch>
	);
}

export function ControlsPanel(props: {
	story: Demo;
	state: Record<string, ControlValue>;
	set: (key: string, value: ControlValue) => void;
	presetNames: string[];
	onPreset: (name: string) => void;
}): JSX.Element {
	return (
		<div class={styles.controls}>
			<Select.Root
				label="Preset"
				positioning={{ sameWidth: true }}
				placeholder="Default"
				onValueChange={(details) => {
					props.onPreset(details.value[0]);
				}}
			>
				<For each={props.presetNames}>
					{(name) => (
						<Select.Option value={name}>{name}</Select.Option>
					)}
				</For>
			</Select.Root>

			<div class={styles.controlList}>
				<For each={Object.entries(props.story.controls)}>
					{([key, control]) => (
						<ControlWidget
							name={key}
							control={control}
							value={props.state[key]}
							onChange={(value) => {
								props.set(key, value);
							}}
						/>
					)}
				</For>
			</div>
		</div>
	);
}
