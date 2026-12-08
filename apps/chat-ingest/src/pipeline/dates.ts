const DEFAULT_START = "18:00";
const DEFAULT_LENGTH_HOURS = 2;
const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const TIME = /^(\d{1,2})[:.h](\d{2})$/;

function split(value: string | null): { date?: string; time?: string } {
	if (!value) return {};
	const [date, time] = value.split("T");
	return {
		...(date !== undefined && { date }),
		...(time ? { time } : {}),
	};
}

/** `9.30`, `9h30` and `09:30` become `HH:MM`; anything else, or an impossible time, is undefined. */
export function normaliseTime(value: string | null): string | undefined {
	const match = TIME.exec(value?.trim() ?? "");
	if (!match) return undefined;
	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	return hours >= HOURS_PER_DAY || minutes >= MINUTES_PER_HOUR
		? undefined
		: `${String(hours).padStart(2, "0")}:${match[2]}`;
}

/** GLiNER2 first, LFM3 as the fallback; the date is trusted only when both agree (bake-off: 91% right when they do). */
export function chooseDate(
	gliner: string | null,
	llm: string | null
): { date?: string; time?: string; agreed: boolean } {
	const first = split(gliner);
	const second = split(llm);
	const isAgreed = Boolean(first.date) && first.date === second.date;
	const chosen = first.date ? first : second;
	const time = chosen.time ?? (isAgreed ? second.time : undefined);
	return {
		...(chosen.date ? { date: chosen.date } : {}),
		...(time ? { time } : {}),
		agreed: isAgreed,
	};
}

/** No end time means start plus two hours; past midnight it wraps and Convex rolls the date. */
export function fillTimes(
	date?: string,
	time?: string,
	endTime?: string
): {
	date?: string;
	startTime?: string;
	endTime?: string;
	timeGuessed: boolean;
} {
	if (!date) return { timeGuessed: false };
	const startTime = time ?? DEFAULT_START;
	const [hours = 0, minutes = 0] = startTime.split(":").map(Number);
	const end =
		endTime ??
		`${String((hours + DEFAULT_LENGTH_HOURS) % HOURS_PER_DAY).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
	return { date, startTime, endTime: end, timeGuessed: time === undefined };
}
