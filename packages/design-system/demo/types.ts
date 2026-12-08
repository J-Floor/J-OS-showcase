import type { JSX } from "solid-js";

/** Supported control widget kinds. */
export type Control =
	| { type: "text"; default: string }
	| { type: "number"; default: number }
	| { type: "boolean"; default: boolean }
	| { type: "select"; options: string[]; default: string };

/** Map of prop name -> control declaration. */
type Controls = Record<string, Control>;

/** The validation and interactivity toggles every text-entry field demo offers. */
export const FIELD_STATE_CONTROLS = {
	invalid: { type: "boolean", default: false },
	required: { type: "boolean", default: false },
	disabled: { type: "boolean", default: false },
	readOnly: { type: "boolean", default: false },
} satisfies Controls;

/** The typed value a control holds: one per control kind. */
type ValueOf<Entry extends Control> = Entry extends { type: "boolean" }
	? boolean
	: Entry extends { type: "number" }
		? number
		: string;

/** The live prop values a demo's `render` gets: one typed value per control. */
type PropsOf<Spec extends Controls> = {
	[Name in keyof Spec]: ValueOf<Spec[Name]>;
};

/** A single component's playground entry (one per `*.demo.tsx` file). */
export type Demo<Spec extends Controls = Controls> = {
	/** Sidebar label; also the discovery key. */
	title: string;
	/** Renders the component from the live prop values. Method syntax keeps it bivariant, so every demo fits the playground's list. */
	render(props: PropsOf<Spec>): JSX.Element;
	/** Tweakable props, each with a default. */
	controls: Spec;
	/** Named partial prop-sets applied via the preset picker. */
	presets?: Record<string, Partial<PropsOf<Spec>>>;
};

/** The text a field gets, or undefined when it is empty. */
export function emptyAsUndefined(text: string): string | undefined {
	return text === "" ? undefined : text;
}

/** The reason a demo gives for a disabled control that has no reason control of its own. */
export const DEMO_DISABLED_REASON = "Not available right now";

/**
 * The disabling props for a demo's `disabled` and `reason` values. The public
 * API wants a reason whenever `disabled` is set, or an explicit opt-out: an
 * empty reason takes the opt-out.
 */
export function disabling(
	// tsgolint-disable-next-line unicorn-consistent-boolean-name -- the parameter is the component's disabled prop, named as the prop
	disabled: boolean,
	reason: string
):
	| { disabled: boolean; disabledReason: string }
	| { disabled: boolean; shamefullyOmitDisabledReason: true } {
	return reason === ""
		? { disabled, shamefullyOmitDisabledReason: true }
		: { disabled, disabledReason: reason };
}

/** Declares a demo; `render` gets its props typed from `controls`. */
export function defineDemo<Spec extends Controls>(
	demo: Demo<Spec>
): Demo<Spec> {
	return demo;
}
