import {
	Button,
	type FieldDefinition,
	Icon,
	morphPart,
	PropertyRow,
	Status,
} from "@j-os/design-system";
import { For, Index, Match, Show, Switch, type JSX } from "solid-js";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type {
	BoardTask,
	PersonStatus,
	StatusFact,
} from "../../../../convex/lib/derive.ts";
import { displayName } from "../../../../convex/lib/names.ts";
import {
	type CardMode,
	fixedField,
	isShown,
	ModeValue,
} from "../../../shared/entity/cardMode.tsx";
import { ICONS } from "../../../shared/icons.ts";
import { factLine, type FactLine } from "../../../shared/log/lifecycleCopy.ts";
import { personFields } from "../fields.ts";
import { useOpenAgreement } from "../openAgreement.ts";
import type { PersonField } from "../ProfileFields.tsx";
import { RoleSection } from "../sheets/RoleSection.tsx";

import { AccessUntilControl, canExtendWindow } from "./AccessUntilControl.tsx";
import { DoorOverrideControl } from "./DoorOverrideControl.tsx";
import styles from "./StatusSection.module.scss";

/**
 * One fact's value. `Status` is the wrapper that owns the colour: it sets
 * `data-status`, and the global rule remaps `--jf-status-fg` off it. An absent
 * tone falls to "neutral", which maps to the default foreground — so there is
 * no branch here and no second colour table to keep in step with the tokens.
 */
function StatusValue(props: {
	line: FactLine;
	field?: FieldDefinition | undefined;
}): JSX.Element {
	return (
		<Status status={props.line.tone}>
			<span class={styles.value} {...morphPart(props.field)}>
				{props.line.value}
			</span>
		</Status>
	);
}

/** The roster column a fact's value shows, worded differently here: the
 *  Guests tab's "Time remaining" is this "Access until". */
const FACT_FIELDS: Partial<Record<StatusFact["id"], FieldDefinition>> = {
	access_until: personFields.timeRemaining,
};

/**
 * The end of this person's window, if that is what this fact is.
 *
 * Returns a value rather than a boolean so `<Match keyed>` can hand the branch
 * something narrowed — the fact union is keyed on `id`, and a boolean guard
 * cannot carry that narrowing across the JSX boundary. Wrapped in an object
 * because `<Match>` tests its `when` for truthiness, and a bare `0` — an
 * `accessUntil` of the epoch, which the imports have already shown they can
 * produce — would read as "no match" and silently withhold the control.
 */
function accessAt(fact: StatusFact): { at: number } | undefined {
	return fact.id === "access_until" ? { at: fact.at } : undefined;
}

/**
 * The "Signed" value, as a way to read the thing that was signed.
 *
 * Only when it IS signed: "Not signed" and "Not required" have no document
 * behind them, so they stay plain text rather than offering a control that
 * would open a blank tab and close it again.
 *
 * The roster row already has this in its actions column; the sheet did not,
 * so the only way to see a member's agreement was to close the sheet and find
 * their row again.
 */
function AgreementValue(props: {
	line: FactLine;
	personId: Id<"people">;
}): JSX.Element {
	const agreement = useOpenAgreement();
	return (
		<Status status={props.line.tone}>
			{/* oxlint-disable-next-line react/forbid-elements -- an underlined bare-button text link inside a Status; Button has no link-text look */}
			<button
				type="button"
				class={styles.link}
				disabled={agreement.loading()}
				onClick={() => {
					agreement.open(props.personId);
				}}
			>
				{props.line.value}
			</button>
		</Status>
	);
}

/**
 * The access-until control. It reads the fact through an accessor, so a query
 * push updates `value` in place: the control keeps its mounted draft (and its
 * focus) instead of remounting, which would commit a half-typed date on unmount.
 */
function AccessUntilField(props: {
	fact: StatusFact;
	person: Doc<"people">;
}): JSX.Element {
	return (
		<Show when={accessAt(props.fact)}>
			{(access) => (
				<AccessUntilControl
					personId={props.person._id}
					value={access().at}
					accessUntilLocal={props.person.accessUntilLocal}
					name={displayName(props.person)}
				/>
			)}
		</Show>
	);
}

/**
 * One fact's value: text, or the control that changes it.
 *
 * Two of these lines are board DECISIONS rather than consequences of one — the
 * door override and the end of a guest's window — so in edit mode they become
 * their controls. Everything else stays text: you change someone's role through
 * the role dialog, not by typing over the word "Member".
 */
function FactValue(props: {
	fact: StatusFact;
	person: Doc<"people">;
	editing?: boolean | undefined;
}): JSX.Element {
	function name(): string {
		return displayName(props.person);
	}
	return (
		<Switch
			fallback={
				<StatusValue
					line={factLine(props.fact)}
					field={FACT_FIELDS[props.fact.id]}
				/>
			}
		>
			<Match
				when={
					props.fact.id === "agreement" &&
					// oxlint-disable-next-line no-domain-decisions -- renders the signed-agreement variant of the agreement fact
					props.fact.state === "signed"
				}
			>
				<AgreementValue
					line={factLine(props.fact)}
					personId={props.person._id}
				/>
			</Match>
			{/* The role is a board decision like the two below it, so in edit
			    mode this line becomes its control rather than the section
			    growing a stray block underneath. An applicant is excluded: an
			    application is decided with the sheet's footer buttons, and the
			    chooser would offer destinations that skip them. */}
			<Match
				when={
					props.editing === true &&
					props.fact.id === "role" &&
					props.person.tier !== "prospect"
				}
			>
				<RoleSection person={props.person} />
			</Match>
			<Match when={props.editing === true && props.fact.id === "door"}>
				<DoorOverrideControl
					personId={props.person._id}
					value={props.person.door?.override ?? "none"}
					name={name()}
				/>
			</Match>
			<Match
				when={
					props.editing === true &&
					props.fact.id === "access_until" &&
					canExtendWindow(props.person)
				}
			>
				<AccessUntilField fact={props.fact} person={props.person} />
			</Match>
		</Switch>
	);
}

/**
 * The sheet's Status section: one labelled line per fact, then whatever the
 * board still owes this person.
 *
 * Values are text, not badges. A row of pills gives every line a different
 * height and pushes the values off the baseline the labels sit on, which is
 * what made the previous version hard to read down. Colour is used sparingly —
 * only where a value is a problem — so it means something when it appears.
 *
 * Most lines are derived and cannot be edited: you change someone's role
 * through the role dialog, not by typing over the word "Member". The two
 * exceptions are the door override and a guest's access end date, which ARE
 * board decisions rather than consequences of one — `editing` swaps each of
 * those lines for its control (see {@link FactValue}).
 */
export function StatusSection(props: {
	status: PersonStatus;
	/** The person, for the lines that are editable rather than derived. */
	person: Doc<"people">;
	/** In edit mode the door and access-until lines become their controls. */
	editing?: boolean | undefined;
	/** Receives the board step ID, not its label — the handler dispatches it. */
	onCompleteBoardTask?: ((stepId: BoardTask["id"]) => void) | undefined;
}): JSX.Element {
	return (
		<div>
			<Index each={props.status.facts}>
				{(fact) => (
					<StatusFactRow
						fact={fact()}
						person={props.person}
						editing={props.editing}
					/>
				)}
			</Index>
			<For each={props.status.boardTasks}>
				{(task) => (
					<BoardTaskRow
						task={task}
						onComplete={props.onCompleteBoardTask}
					/>
				)}
			</For>
		</div>
	);
}

/** One status line as the sheet shows it. A card's held call passes `held`: the record field the line
 *  shows and the card's mode, so a held value shows old → new inside the value cell. */
export function StatusFactRow(props: {
	fact: StatusFact;
	person?: Doc<"people"> | undefined;
	editing?: boolean | undefined;
	/** A held call: the record field the line shows, the card's mode, and the value after the call (null
	 *  when the call clears it, shown as "—"). `fact` is the line's label source. */
	held?:
		| {
				name: PersonField;
				mode: CardMode<PersonField>;
				value: StatusFact | null;
		  }
		| undefined;
}): JSX.Element {
	return (
		<Show
			when={props.held}
			keyed
			fallback={
				<SheetFactRow
					fact={props.fact}
					person={props.person}
					editing={props.editing}
				/>
			}
		>
			{(held) => (
				<HeldFactRow
					fact={props.fact}
					name={held.name}
					mode={held.mode}
					value={held.value}
				/>
			)}
		</Show>
	);
}

/** The sheet's line: the label, then the value and its control (see FactValue). */
function SheetFactRow(props: {
	fact: StatusFact;
	person?: Doc<"people"> | undefined;
	editing?: boolean | undefined;
}): JSX.Element {
	return (
		<Show when={props.person}>
			{(person) => (
				<PropertyRow
					icon={factLine(props.fact).icon}
					label={factLine(props.fact).label}
				>
					<FactValue
						fact={props.fact}
						person={person()}
						editing={props.editing}
					/>
				</PropertyRow>
			)}
		</Show>
	);
}

/** A held call's line: one row, the value cell holding ModeValue's old → new. */
function HeldFactRow(props: {
	fact: StatusFact;
	name: PersonField;
	mode: CardMode<PersonField>;
	value: StatusFact | null;
}): JSX.Element {
	return (
		<Show when={isShown(props.mode, props.name)}>
			<PropertyRow
				icon={factLine(props.fact).icon}
				label={factLine(props.fact).label}
			>
				<ModeValue
					mode={props.mode}
					name={props.name}
					field={fixedField(props.value)}
				>
					{(field) => <HeldFactValue fact={field.value()} />}
				</ModeValue>
			</PropertyRow>
		</Show>
	);
}

/** A held value's text, the same text the sheet's line shows; "—" when the record holds none. */
function HeldFactValue(props: {
	fact: StatusFact | null | undefined;
}): JSX.Element {
	return (
		<Show when={props.fact} keyed fallback={<span>—</span>}>
			{(fact) => (
				<StatusValue
					line={factLine(fact)}
					field={FACT_FIELDS[fact.id]}
				/>
			)}
		</Show>
	);
}

/** One open board task: its label, and the Done button when the sheet can complete it. A held call
 *  passes `held`, and the task it ticks shows with its old → new (a step not yet ticked reads "—"). */
export function BoardTaskRow(props: {
	task: BoardTask | null | undefined;
	onComplete?: ((stepId: BoardTask["id"]) => void) | undefined;
	held?: { mode: CardMode<PersonField> } | undefined;
}): JSX.Element {
	return (
		<Show
			when={props.held}
			keyed
			fallback={
				<Show when={props.task} keyed>
					{(task) => (
						<PropertyRow icon="pending_actions" label="Board to do">
							<span class={styles.task}>
								<span>{task.label}</span>
								<Show when={props.onComplete}>
									{(complete) => (
										<Button
											variant="secondary"
											onClick={() => {
												// The ID, not the label. The handler
												// dispatches it straight through to
												// completeBoardStep.
												complete()(task.id);
											}}
										>
											<Icon>{ICONS.check}</Icon>
											Done
										</Button>
									)}
								</Show>
							</span>
						</PropertyRow>
					)}
				</Show>
			}
		>
			{(held) => (
				<Show when={isShown(held.mode, "boardStep")}>
					<PropertyRow icon="pending_actions" label="Board to do">
						<ModeValue
							mode={held.mode}
							name="boardStep"
							field={fixedField(props.task)}
						>
							{(field) => (
								<Show
									when={field.value()}
									keyed
									fallback={<span>—</span>}
								>
									{(task) => (
										<span class={styles.task}>
											<span>{task.label}</span>
										</span>
									)}
								</Show>
							)}
						</ModeValue>
					</PropertyRow>
				</Show>
			)}
		</Show>
	);
}
