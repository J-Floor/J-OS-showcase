import { mapPhoto } from "../content.ts";

export const spaceCopy = {
	title: "A base to build and ship.",
	intro: "Our base in the heart of Zurich is the home of our community.",
	groups: [
		{
			icon: "build",
			title: "Everything to build, 24/7.",
			text: "Non-stop access to the essentials, coffee included: fast internet, desks and room for anything you need to build.",
		},
		{
			icon: "idea",
			title: "Industry agnostic.",
			text: "Physical AI, agentic software, biotech, hardware. Whatever the field, our playground is the frontier.",
		},
		{
			icon: "own",
			title: "No equity. No fees. No program.",
			text: "Members own 100% of what they build. No batches, no one-size-fits-all: everyone builds their own way.",
		},
	] as const,
	/** The photo of the space itself. */
	photo: mapPhoto,
};

/** The cities that send people to Zurich, and how each route bows. */
