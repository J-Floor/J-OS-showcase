import { ErrorBoundary } from "@j-os/design-system";

import { defineDemo } from "../../../demo/types.ts";

function boom(): never {
	// tsgolint-disable-next-line no-throw -- the demo's point: the boundary needs a render error to catch
	throw new Error("Demo error: the component exploded.");
}

function Boom(props: { explode: boolean }) {
	return (
		<span>
			{props.explode
				? boom()
				: "Working fine. Toggle “explode” to trigger the boundary."}
		</span>
	);
}

export const errorBoundaryDemo = defineDemo({
	title: "ErrorBoundary",
	render: (props) => (
		<ErrorBoundary
			onError={(error) => {
				// oxlint-disable-next-line eslint/no-console -- the demo shows the callback firing
				console.info("onError:", error);
			}}
		>
			<Boom explode={props.explode} />
		</ErrorBoundary>
	),
	controls: {
		explode: { type: "boolean", default: false },
	},
	presets: {
		Error: { explode: true },
	},
});
