import { type JSX, Show } from "solid-js";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import type { BoardTask, StatusFact } from "../../../../convex/lib/derive.ts";
import type { Stage, Tier } from "../../../../convex/lib/lifecycleTypes.ts";
import { BOARD_STEPS } from "../../../../convex/lib/onboardingSteps.ts";
import type { PersonRow } from "../../../../convex/people.ts";
import {
	type CliCards,
	cliModeOf,
	valuesOf,
} from "../../../shared/entity/cardEntry.ts";
import { type CardMode, isShown } from "../../../shared/entity/cardMode.tsx";
import type {
	FundingStage,
	ProductStage,
	Vertical,
} from "../../../shared/venture/options.ts";
import { TeamSizeField, type PersonField } from "../ProfileFields.tsx";
import { EditableDetail } from "../sheets/PersonEditor.tsx";
import { BoardTaskRow, StatusFactRow } from "../status/StatusSection.tsx";

/** The values a held person record carries: only the fields the call names, under their record names. */
type PersonCardValues = {
	firstName: string;
	lastName: string;
	email: string;
	phone: string | null;
	vertical: Vertical[];
	ventureName: string | null;
	description: string | null;
	whyJoin: string | null;
	pastBuilt: string | null;
	referral: string | null;
	teamSize: number | null;
	productStage: ProductStage | null;
	fundingStage: FundingStage | null;
	tier: Tier;
	stage: Stage;
	accessUntil: number | null;
	accessUntilLocal: string | null;
	hostedById: Id<"people"> | null;
	boardStep: string | null;
};

/** The person the editor rows read, built from a held record. The record holds only the fields the call
 *  names (no id, no auth or door data), and a row shows only those. The venture fields are nested here
 *  because the editor reads them there; their held `before` values stay keyed by the flat arg names. The
 *  host reads its name from the server's `names` (see `names` on EditableDetail). */
function personOf(record: PageCardRecord): PersonRow {
	const values = valuesOf<PersonCardValues>(record);
	const hostId = values.hostedById;
	return {
		firstName: values.firstName,
		lastName: values.lastName,
		email: values.email,
		phone: values.phone,
		vertical: values.vertical,
		hostedById: hostId,
		venture: {
			name: values.ventureName,
			description: values.description,
			whyJoin: values.whyJoin,
			pastBuilt: values.pastBuilt,
			referral: values.referral,
			teamSize: values.teamSize,
			productStage: values.productStage,
			fundingStage: values.fundingStage,
		},
	} as unknown as PersonRow;
}

/** A record value as the status line it shows: the role, the state, the access end, or the board step. */
function roleFact(tier: Tier): StatusFact {
	return { id: "role", tier };
}
function stateFact(stage: Stage): StatusFact {
	// The state's tone is the backend's (`tierTone`, computed from the person); a held call does not carry it.
	return { id: "state", stage, tone: "neutral" };
}
/** The access end as its line. A held call carries the instant only, so the line dates it from the instant. */
function accessFact(
	at: number | null | undefined,
	local: string | null | undefined
): StatusFact | null {
	if (at === null || at === undefined) return null;
	return local === null || local === undefined
		? { id: "access_until", at }
		: { id: "access_until", at, local };
}
/** The board step a held call ticks, by its id, with the label `BOARD_STEPS` gives it. */
function boardTaskOf(stepId: string | null | undefined): BoardTask | null {
	const step = BOARD_STEPS.find((candidate) => candidate.id === stepId);
	return step === undefined ? null : { id: step.id, label: step.label };
}

/** The statuses a record holds before the call, for the fields it names: each as the line it shows. */
function heldBeforeOf(
	record: PageCardRecord
): Partial<Record<PersonField, unknown>> {
	const before = record.before as Partial<PersonCardValues>;
	return {
		...(Object.hasOwn(before, "tier") && {
			tier: roleFact(before.tier!),
		}),
		...(Object.hasOwn(before, "stage") && {
			stage: stateFact(before.stage!),
		}),
		...(Object.hasOwn(before, "accessUntil") && {
			accessUntil: accessFact(
				before.accessUntil,
				before.accessUntilLocal
			),
		}),
		...(Object.hasOwn(before, "boardStep") && {
			boardStep: boardTaskOf(before.boardStep),
		}),
	};
}

/** The lines a held record shows after the call, each as its status fact (null when the record names none). */
function factsAfter(record: PageCardRecord): {
	role: StatusFact | null;
	state: StatusFact | null;
	access: StatusFact | null;
	board: BoardTask | null;
} {
	const values = valuesOf<PersonCardValues>(record);
	return {
		role: values.tier === undefined ? null : roleFact(values.tier),
		state: values.stage === undefined ? null : stateFact(values.stage),
		access: accessFact(values.accessUntil, values.accessUntilLocal),
		board: boardTaskOf(values.boardStep),
	};
}

/** The held record's status lines: each line's value after the call, with its value before under the same field.
 *  The access line shows whenever the call names the field, so a cleared window reads old → "—". Its label
 *  comes from the after value, or from the before value when the call clears it. */
function StatusLines(props: { record: PageCardRecord }): JSX.Element {
	function mode(): Extract<CardMode<PersonField>, { kind: "cli" }> {
		return {
			...cliModeOf<PersonField>(props.record),
			before: heldBeforeOf(props.record),
		};
	}
	function accessLabel(): StatusFact | null {
		const after = factsAfter(props.record).access;
		if (after !== null) return after;
		const before = props.record.before as Partial<PersonCardValues>;
		return accessFact(before.accessUntil, before.accessUntilLocal);
	}
	return (
		<>
			<Show when={factsAfter(props.record).role} keyed>
				{(fact) => (
					<StatusFactRow
						fact={fact}
						held={{ name: "tier", mode: mode(), value: fact }}
					/>
				)}
			</Show>
			<Show when={factsAfter(props.record).state} keyed>
				{(fact) => (
					<StatusFactRow
						fact={fact}
						held={{ name: "stage", mode: mode(), value: fact }}
					/>
				)}
			</Show>
			<Show when={accessLabel()} keyed>
				{(fact) => (
					<StatusFactRow
						fact={fact}
						held={{
							name: "accessUntil",
							mode: mode(),
							value: factsAfter(props.record).access,
						}}
					/>
				)}
			</Show>
			<BoardTaskRow
				task={factsAfter(props.record).board}
				held={{ mode: mode() }}
			/>
		</>
	);
}

/** A held person call's card: the person's rows and status lines, read-only, for the fields the call names. */
function PersonCard(props: { record: PageCardRecord }): JSX.Element {
	function mode(): CardMode<PersonField> {
		return cliModeOf<PersonField>(props.record);
	}
	return (
		<>
			<EditableDetail
				person={personOf(props.record)}
				isOpen={() => false}
				mode={mode()}
				names={props.record.names}
			/>
			{/* The board sheet has no team size row, so the card shows the shared one (MyProfile's) for a held
			    team size. */}
			<Show when={isShown(mode(), "teamSize")}>
				<TeamSizeField
					mode={mode()}
					value={
						valuesOf<PersonCardValues>(props.record).teamSize ??
						undefined
					}
					onCommit={() => {}}
				/>
			</Show>
			<StatusLines record={props.record} />
		</>
	);
}

/** The person commands a held call can name, each rendered by the person card. */
export const PEOPLE_CLI_CARDS: CliCards = {
	"people.update": PersonCard,
	"people.transition": PersonCard,
	"people.transition-many": PersonCard,
	"people.kick-out": PersonCard,
	"people.complete-board-step": PersonCard,
	"applications.decide": PersonCard,
	"applications.decide-many": PersonCard,
	"guests.set-access": PersonCard,
	"guests.set-host": PersonCard,
	"guests.upgrade-to-member": PersonCard,
};
