import { machine } from "@j-os/machine";

export const choices = {
	space: ["a", "b", "c"],
	backers: ["a", "b"],
	events: ["a", "b"],
} as const;
export type Options = {
	space: "a" | "b" | "c";
	backers: "a" | "b";
	events: "a" | "b";
};
export const initialOptions: Options = {
	space: "a",
	backers: "a",
	events: "a",
};
export type OptionsState = { kind: "choosing"; options: Options };
export const initialState: OptionsState = {
	kind: "choosing",
	options: initialOptions,
};
export type OptionEvent =
	| { type: "select"; section: string; option: string }
	| { type: "load"; search: string };

function pick(
	state: OptionsState,
	section: string,
	option: string | null
): OptionsState {
	if (option === null || !Object.hasOwn(choices, section)) return state;
	const allowed: readonly string[] = choices[section as keyof typeof choices];
	if (!allowed.includes(option)) return state;
	return { ...state, options: { ...state.options, [section]: option } };
}

function select(
	state: OptionsState,
	event: Extract<OptionEvent, { type: "select" }>
): OptionsState {
	return pick(state, event.section, event.option);
}

function load(
	state: OptionsState,
	event: Extract<OptionEvent, { type: "load" }>
): OptionsState {
	const params = new URLSearchParams(event.search);
	return Object.keys(choices).reduce(
		(next, section) => pick(next, section, params.get(section)),
		state
	);
}

const optionsMachine = machine<OptionsState, OptionEvent>({
	name: "mobile options",
}).on({ choosing: { select, load } });

export const transition = optionsMachine.transition;
