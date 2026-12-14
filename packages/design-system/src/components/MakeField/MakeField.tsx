import { Field, type FieldRootProps } from "@ark-ui/solid/field";
import clsx from "clsx";
import {
	createEffect,
	createUniqueId,
	type JSX,
	Show,
	splitProps,
} from "solid-js";

import {
	separateDisablingProps,
	type DisablingState,
} from "../../utils/disablingProps.ts";
import { requiredWhenEditable } from "../../utils/makeFieldProps.ts";
import {
	getPartStyles,
	type WithPartClasses,
} from "../../utils/partStyling.ts";
import { MakeDisablable } from "../MakeDisablable/MakeDisablable.tsx";
import { Status } from "../Status/Status.tsx";

import styles from "./MakeField.module.scss";

export type MakeFieldProps = Omit<FieldRootProps, "asChild"> & {
	/** Field label: the control's accessible name, so it is required. */
	label: string;
	/** Hide the label visually; it stays in the DOM as the accessible name. */
	labelHidden?: boolean | undefined;
	/** Helper text shown below the field while it is valid. */
	helperText?: string | undefined;
	/** Error text shown below the field while it is invalid. */
	errorText?: string | undefined;
	/** Called when the label is clicked. */
	onLabelClicked?: (() => void) | undefined;
	/** Called to focus the underlying field (e.g. from the required indicator). */
	focusField?: (() => void) | undefined;
} & Omit<DisablingState, "disabled"> &
	WithPartClasses<"label" | "helperText" | "errorText" | "requiredIndicator">;

/**
 * Shared field wrapper (label + helper/error text + invalid state) over
 * `@ark-ui/solid` Field. Input / NumberInput / Select extend `MakeFieldProps`.
 * The label is always rendered, since it names the control; `labelHidden`
 * only takes it out of the visual layout.
 *
 * Ported from EmboUI's MakeField. React→Solid: no `forwardRef`; `props` kept
 * un-destructured for reactivity; `splitProps` separates consumer-only props
 * from the props forwarded to `Field.Root`. The field output is wrapped in
 * `MakeDisablable` so all fields get the disabled dim + reason tooltip; a shared
 * base ID is namespaced as `field::{id}` so the Tooltip targets Field's trigger.
 */
export function MakeField(props: MakeFieldProps): JSX.Element {
	const [others, disabling] = separateDisablingProps(props);
	const [, rootProps] = splitProps(others, [
		"label",
		"labelHidden",
		"helperText",
		"errorText",
		"onLabelClicked",
		"focusField",
		"children",
		"classOverride",
		"disabled",
	]);

	createEffect(() => {
		if (import.meta.env.DEV && !props.label.trim()) {
			// oxlint-disable-next-line eslint/no-console -- a warning for the developer, not the user
			console.warn(
				"MakeField: an empty label leaves the control unnamed. Pass a real label, with labelHidden if it should not show."
			);
		}
	});

	const generatedId = createUniqueId();
	function sharedBaseId(): string {
		return rootProps.id ?? generatedId;
	}
	// Field namespaces its trigger element as "field::{id}".
	function disabledReasonTooltipId(): string {
		return `field::${sharedBaseId()}`;
	}

	return (
		<MakeDisablable
			disabled={disabling.disabled}
			disabledReason={disabling.disabledReason}
			shamefullyOmitDisabledReason={
				disabling.shamefullyOmitDisabledReason
			}
			disabledReasonTooltipId={disabledReasonTooltipId()}
		>
			<Field.Root
				{...rootProps}
				id={sharedBaseId()}
				{...(disabling.disabled !== undefined && {
					disabled: disabling.disabled,
				})}
				required={requiredWhenEditable(props, props)}
				class={clsx(styles.field, rootProps.class)}
			>
				<Status status={props.invalid ? "error" : "neutral"}>
					<Field.Label
						class={getPartStyles(styles, props, "label")}
						data-hidden={props.labelHidden ? "" : undefined}
						onClick={() => props.onLabelClicked?.()}
					>
						{props.label}
					</Field.Label>
					<RequiredText
						class={getPartStyles(
							styles,
							props,
							"requiredIndicator"
						)}
						labelHidden={props.labelHidden}
						onClick={() => props.focusField?.()}
					/>
					{props.children}
					<Show when={props.helperText && !props.invalid}>
						<Field.HelperText
							class={getPartStyles(styles, props, "helperText")}
						>
							{props.helperText}
						</Field.HelperText>
					</Show>
					<Field.ErrorText
						class={getPartStyles(styles, props, "errorText")}
					>
						{props.errorText}
					</Field.ErrorText>
				</Status>
			</Field.Root>
		</MakeDisablable>
	);
}

/** The "Required" text at the end of the label row. With the label hidden
 *  there is no row, so it would cover the control: it is left out, and the
 *  control still carries aria-required. */
function RequiredText(props: {
	class: string;
	labelHidden: boolean | undefined;
	onClick: () => void;
}) {
	return (
		<Show when={!props.labelHidden}>
			<Field.RequiredIndicator
				class={props.class}
				onClick={props.onClick}
			>
				Required
			</Field.RequiredIndicator>
		</Show>
	);
}
