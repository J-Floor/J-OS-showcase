import { Change } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

export const changeDemo = defineDemo({
	title: "Change",
	render: () => (
		<div>
			<p>
				<Change
					before={<span>Draft</span>}
					after={<span>Published</span>}
				/>
			</p>
			<p>
				<Change
					before={<span>31 Dec 2026</span>}
					after={<span>15 Dec 2026</span>}
				/>
			</p>
			<p>
				<Change
					label="Due date"
					before={<span>31 Dec 2026</span>}
					after={<span>15 Dec 2026</span>}
				/>
			</p>
		</div>
	),
	controls: {},
	presets: {},
});
