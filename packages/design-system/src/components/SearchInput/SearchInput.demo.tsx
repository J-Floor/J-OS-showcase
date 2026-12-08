import { SearchInput } from "@j-os/design-system";
import { createSignal, untrack } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

export const searchInputDemo = defineDemo({
	title: "SearchInput",
	render: (props) => {
		const [query, setQuery] = createSignal(untrack(() => props.value));
		return (
			<SearchInput
				label="Search"
				labelHidden
				placeholder={props.placeholder}
				value={query()}
				onValueChange={setQuery}
			/>
		);
	},
	controls: {
		placeholder: { type: "text", default: "Search rules" },
		value: { type: "text", default: "" },
	},
	presets: {
		Filled: { value: "dishwasher" },
	},
});
