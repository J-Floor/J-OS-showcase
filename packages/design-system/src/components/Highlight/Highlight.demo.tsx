import { Highlight } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const highlightDemo = defineDemo({
	title: "Highlight",
	render: (props) => (
		<p>
			<Highlight
				text="Ada Lovelace wrote the first algorithm for the Analytical Engine"
				query={props.query}
			/>
		</p>
	),
	controls: {
		query: { type: "text", default: "a" },
	},
	presets: {
		// Lowercase against capitalised words — the case that highlights nothing
		// without `ignoreCase`.
		"Case-insensitive": { query: "ada" },
		"Several words": { query: "the" },
	},
});
