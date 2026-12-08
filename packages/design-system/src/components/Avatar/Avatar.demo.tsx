import { Avatar } from "@j-os/design-system";

import { defineDemo, emptyAsUndefined } from "../../../demo/types.ts";

export const avatarDemo = defineDemo({
	title: "Avatar",
	render: (props) => (
		<Avatar name={props.name} src={emptyAsUndefined(props.src)} />
	),
	controls: {
		name: { type: "text", default: "Ada Lovelace" },
		src: { type: "text", default: "" },
	},
	presets: {
		Initials: { name: "Ada Lovelace", src: "" },
		SingleName: { name: "Prince", src: "" },
		Image: {
			name: "Ada Lovelace",
			src: "https://i.pravatar.cc/80",
		},
	},
});
