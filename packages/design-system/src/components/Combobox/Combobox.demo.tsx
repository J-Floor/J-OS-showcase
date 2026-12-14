import { Combobox } from "@j-os/design-system";
import { For, Show } from "solid-js";

import { FRAMEWORKS } from "../../../demo/fixtures.ts";
import { defineDemo } from "../../../demo/types.ts";

const frameworks = FRAMEWORKS;

const ROSTER_NAME = "1,000 people";
const FIRST_NAMES = [
	"Ada",
	"Ben",
	"Chloe",
	"Dev",
	"Esi",
	"Farid",
	"Grace",
	"Hana",
	"Ivo",
	"Jun",
	"Kira",
	"Leo",
	"Mara",
	"Nils",
	"Oda",
	"Pia",
	"Quinn",
	"Rafa",
	"Sana",
	"Tomas",
];
const LAST_NAMES = [
	"Okafor",
	"Lindqvist",
	"Moreau",
	"Tanaka",
	"Reyes",
	"Novak",
	"Haddad",
	"Brooks",
	"Ferreira",
	"Kowalski",
	"Lund",
	"Mensah",
	"Nakamura",
	"Oduya",
	"Petrov",
	"Quintero",
	"Rossi",
	"Sato",
	"Teixeira",
	"Ueda",
	"Varga",
	"Weber",
	"Xu",
	"Yilmaz",
	"Zanetti",
	"Adeyemi",
	"Berg",
	"Castillo",
	"Dahl",
	"Eriksen",
	"Fontaine",
	"Gruber",
	"Hussein",
	"Ishida",
	"Jansen",
	"Kaya",
	"Lombardi",
	"Marsh",
	"Nielsen",
	"Ochoa",
	"Pereira",
	"Quist",
	"Roth",
	"Silva",
	"Thorsen",
	"Umar",
	"Vidal",
	"Wallin",
	"Yamada",
	"Zeller",
];
const roster = Array.from({ length: 1000 }, (_, index) => ({
	value: `person-${String(index)}`,
	name: `${FIRST_NAMES[index % FIRST_NAMES.length] ?? ""} ${LAST_NAMES[Math.floor(index / FIRST_NAMES.length) % LAST_NAMES.length] ?? ""}`,
}));

export const comboboxDemo = defineDemo({
	title: "Combobox",
	render: (props) => (
		// `virtualize` is read once, when the Root mounts: flipping it remounts the Root.
		<For each={[props.virtualize]}>
			{() => (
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
					virtualize={props.virtualize}
				>
					<Show
						when={props.roster === ROSTER_NAME}
						fallback={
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
						}
					>
						<For each={roster}>
							{(person) => (
								<Combobox.Option value={person.value}>
									{person.name}
								</Combobox.Option>
							)}
						</For>
					</Show>
					<Combobox.Empty>{props.emptyText}</Combobox.Empty>
				</Combobox.Root>
			)}
		</For>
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
		virtualize: { type: "boolean", default: false },
		roster: {
			type: "select",
			options: ["Frameworks", ROSTER_NAME],
			default: "Frameworks",
		},
	},
	presets: {
		Multiple: { multiple: true },
		Error: { invalid: true },
		Disabled: { disabled: true },
		"Virtualised: 1,000 people": {
			roster: ROSTER_NAME,
			virtualize: true,
		},
	},
});
