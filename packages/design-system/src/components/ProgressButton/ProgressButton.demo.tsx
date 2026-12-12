import { LockIcon } from "@j-os/design-system";
import { createEffect, createSignal, on } from "solid-js";

import { defineDemo } from "../../../demo/types.ts";

import type { ButtonProgress, ProgressTone } from "./ProgressButton.tsx";
import { ProgressButton } from "./ProgressButton.tsx";

function progressFor(
	state: string,
	tone: ProgressTone,
	durationMs: number,
	isTimed: boolean
): ButtonProgress | undefined {
	if (state === "busy") return { state: "busy" };
	if (state === "running") return { state: "running", durationMs };
	if (state === "done")
		return {
			state: "done",
			tone,
			durationMs: isTimed ? durationMs : undefined,
		};
	return undefined;
}

export const progressButtonDemo = defineDemo({
	title: "ProgressButton",
	render: (props) => {
		// A dismissed warning goes back to idle; any control change re-arms it.
		const [dismissed, setDismissed] = createSignal(false);
		createEffect(
			on(
				[
					() => props.state,
					() => props.tone,
					() => props.message,
					() => props.isTimed,
					() => props.link,
				],
				() => setDismissed(false),
				{ defer: true }
			)
		);
		return (
			<ProgressButton
				icon={<LockIcon open={false} />}
				progress={
					dismissed()
						? undefined
						: progressFor(
								props.state,
								props.tone as ProgressTone,
								props.durationMs,
								props.isTimed
							)
				}
				message={
					props.link ? (
						<>
							{props.message}{" "}
							<a href="#wifi-details">Wi-Fi details</a>
						</>
					) : (
						props.message
					)
				}
				onDismiss={
					props.state === "done" && props.tone === "warning"
						? () => setDismissed(true)
						: undefined
				}
			>
				{props.label}
			</ProgressButton>
		);
	},
	controls: {
		label: { type: "text", default: "Unlock" },
		state: {
			type: "select",
			options: ["idle", "busy", "running", "done"],
			default: "idle",
		},
		tone: {
			type: "select",
			options: ["neutral", "success", "warning", "error"],
			default: "success",
		},
		durationMs: { type: "number", default: 4000 },
		isTimed: { type: "boolean", default: true },
		message: { type: "text", default: "Waking the door…" },
		link: { type: "boolean", default: false },
	},
	presets: {
		Idle: { state: "idle" },
		Busy: { state: "busy" },
		Running: { state: "running" },
		Open: { state: "done", tone: "success", message: "Open" },
		Warning: {
			state: "done",
			tone: "warning",
			message: "Join.",
			link: true,
			isTimed: false,
		},
		Failed: {
			state: "done",
			tone: "error",
			message: "Couldn't open",
			isTimed: false,
		},
	},
});
