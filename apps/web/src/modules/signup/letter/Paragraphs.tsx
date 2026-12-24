import type { JSX } from "solid-js";

import {
	NAME_MAX,
	TEXT_MAX,
	VENTURE_NAME_MAX,
} from "../../../../convex/lib/validate.ts";
import { APP_NAME } from "../../../lib/constants.ts";
import {
	fundingStageOptions,
	productStageOptions,
} from "../../../shared/venture/options.ts";
import type { SignUpForm } from "../signUpForm.ts";

import { Blank, LongBlank, StageBlank } from "./Blank.tsx";
import { IndustryBlank } from "./IndustryBlank.tsx";
import styles from "./Letter.module.scss";
import { fieldState, Problems } from "./problems.tsx";

export type ParagraphProps = { form: SignUpForm; id: string };

/** Team size is a count of people: digits only, three at most. */
const TEAM_SIZE_DIGITS = 3;
function onlyDigits(value: string): string {
	return value.replaceAll(/\D/g, "").slice(0, TEAM_SIZE_DIGITS);
}

/** The applicant's name: the first and last name blanks. */
function NameBlanks(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<>
			<Blank
				label="First name"
				value={props.form.fields.firstName()}
				onValue={(value) => {
					props.form.fields.setFirstName(value);
				}}
				placeholder="First name"
				autocomplete="given-name"
				maxLength={NAME_MAX}
				required
				{...fieldState(props.form, props.id, () => errors().firstName)}
			/>{" "}
			<Blank
				label="Last name"
				value={props.form.fields.lastName()}
				onValue={(value) => {
					props.form.fields.setLastName(value);
				}}
				placeholder="last name"
				autocomplete="family-name"
				maxLength={NAME_MAX}
				required
				after="."
				{...fieldState(props.form, props.id, () => errors().lastName)}
			/>
		</>
	);
}

/** The venture's name and its industries. */
function VentureBlanks(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<>
			<Blank
				label="Venture / project name"
				value={props.form.fields.ventureName()}
				onValue={(value) => {
					props.form.fields.setVentureName(value);
				}}
				placeholder="venture or project name"
				autocomplete="organization"
				maxLength={VENTURE_NAME_MAX}
				required
				{...fieldState(
					props.form,
					props.id,
					() => errors().ventureName
				)}
			/>{" "}
			in{" "}
			<IndustryBlank
				value={props.form.fields.verticals()}
				onValue={(value) => {
					props.form.fields.setVerticals(value);
				}}
				after="."
				{...fieldState(props.form, props.id, () => errors().verticals)}
			/>
		</>
	);
}

/** The opening: who is applying, what for, in which industries. */
export function OpeningLine(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<div class={styles.para} data-paragraph>
			My name is <NameBlanks form={props.form} id={props.id} /> I am
			building <VentureBlanks form={props.form} id={props.id} />
			<Problems
				form={props.form}
				id={props.id}
				lines={[
					["First name", () => errors().firstName],
					["Last name", () => errors().lastName],
					["Venture / project name", () => errors().ventureName],
					["Industry / vertical", () => errors().verticals],
				]}
			/>
		</div>
	);
}

/** What the venture is about, in a few sentences. */
export function PitchLine(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<div class={styles.para}>
			In a few sentences, here is what it is about:
			<LongBlank
				label="What is your venture/project about?"
				value={props.form.fields.description()}
				onValue={(value) => {
					props.form.fields.setDescription(value);
				}}
				placeholder="What is it about? A few sentences, elevator pitch style."
				maxLength={TEXT_MAX}
				required
				{...fieldState(
					props.form,
					props.id,
					() => errors().description
				)}
			/>
			<Problems
				form={props.form}
				id={props.id}
				lines={[["What it is about", () => errors().description]]}
			/>
		</div>
	);
}

/** The stages, and how many people will use the space. */
export function StagesLine(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<div class={styles.para}>
			Our product stage:{" "}
			<StageBlank
				label="Product stage"
				placeholder="pick one"
				options={productStageOptions}
				value={props.form.fields.productStage()}
				onValue={(value) => {
					props.form.fields.setProductStage(value);
				}}
				after="."
				{...fieldState(
					props.form,
					props.id,
					() => errors().productStage
				)}
			/>{" "}
			Our funding:{" "}
			<StageBlank
				label="Funding stage"
				placeholder="pick one"
				options={fundingStageOptions}
				value={props.form.fields.fundingStage()}
				onValue={(value) => {
					props.form.fields.setFundingStage(value);
				}}
				after="."
				{...fieldState(
					props.form,
					props.id,
					() => errors().fundingStage
				)}
			/>{" "}
			People who will use the space:{" "}
			<Blank
				label="Team size"
				inputMode="numeric"
				autocomplete="off"
				value={props.form.fields.teamSize()}
				onValue={(value) => {
					props.form.fields.setTeamSize(value);
				}}
				clean={onlyDigits}
				placeholder="1"
				required
				after="."
				{...fieldState(props.form, props.id, () => errors().teamSize)}
			/>
			<p class={styles.note}>Each member should apply separately.</p>
			<Problems
				form={props.form}
				id={props.id}
				lines={[
					["Product stage", () => errors().productStage],
					["Funding stage", () => errors().fundingStage],
					["Team size", () => errors().teamSize],
				]}
			/>
		</div>
	);
}

/** What the applicant has built before. */
export function BuiltLine(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<div class={styles.para}>
			Before this, I built:
			<LongBlank
				label="What have you built before?"
				value={props.form.fields.pastBuilt()}
				onValue={(value) => {
					props.form.fields.setPastBuilt(value);
				}}
				placeholder="A short summary is fine."
				maxLength={TEXT_MAX}
				required
				{...fieldState(props.form, props.id, () => errors().pastBuilt)}
			/>
			<Problems
				form={props.form}
				id={props.id}
				lines={[
					["What you have built before", () => errors().pastBuilt],
				]}
			/>
		</div>
	);
}

/** Why they want to join. */
export function WhyLine(props: ParagraphProps): JSX.Element {
	function errors() {
		return props.form.errors();
	}
	return (
		<div class={styles.para}>
			I want to join {APP_NAME} because:
			<LongBlank
				label={`Why do you want to join ${APP_NAME}?`}
				value={props.form.fields.whyJoin()}
				onValue={(value) => {
					props.form.fields.setWhyJoin(value);
				}}
				placeholder="Tell the board why."
				maxLength={TEXT_MAX}
				required
				{...fieldState(props.form, props.id, () => errors().whyJoin)}
			/>
			<Problems
				form={props.form}
				id={props.id}
				lines={[["Why you want to join", () => errors().whyJoin]]}
			/>
		</div>
	);
}
