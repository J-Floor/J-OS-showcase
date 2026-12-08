import { Kbd } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

import styles from "./Kbd.demo.module.scss";

export const kbdDemo = defineDemo({
	title: "Kbd",
	render: () => (
		<span class={styles.row}>
			<Kbd shortcut="Mod+K" />
			<Kbd shortcut="Mod+Shift+P" />
			<Kbd shortcut="Escape" />
			<Kbd shortcut="Enter" />
			<Kbd shortcut="ArrowUp" />
			<Kbd shortcut="Enter">to open</Kbd>
		</span>
	),
	controls: {},
	presets: {},
});
