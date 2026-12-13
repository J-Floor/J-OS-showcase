import { type AgreementsError, agreementsMessages } from "./agreements.ts";
import { type AuthError, authMessages } from "./auth.ts";
import { type ChatError, chatMessages } from "./chat.ts";
import { type CliError, cliMessages } from "./cli.ts";
import { type DoorError, doorMessages } from "./door.ts";
import { type EventsError, eventsMessages } from "./events.ts";
import { type InputError, inputMessages } from "./input.ts";
import { type InventoryError, inventoryMessages } from "./inventory.ts";
import { type NotifyError, notifyMessages } from "./notify.ts";
import { type OccupancyError, occupancyMessages } from "./occupancy.ts";
import { type PeopleError, peopleMessages } from "./people.ts";
import { type PerksError, perksMessages } from "./perks.ts";
import { type TasksError, tasksMessages } from "./tasks.ts";
import { type TvError, tvMessages } from "./tv.ts";
import { type WifiError, wifiMessages } from "./wifi.ts";

export type AppError =
	| CliError
	| AgreementsError
	| AuthError
	| ChatError
	| DoorError
	| EventsError
	| InputError
	| InventoryError
	| NotifyError
	| OccupancyError
	| PeopleError
	| PerksError
	| TasksError
	| TvError
	| WifiError;

const MESSAGES: Record<AppError["type"], string> = {
	...cliMessages,
	...agreementsMessages,
	...authMessages,
	...chatMessages,
	...doorMessages,
	...eventsMessages,
	...inputMessages,
	...inventoryMessages,
	...notifyMessages,
	...occupancyMessages,
	...peopleMessages,
	...perksMessages,
	...tasksMessages,
	...tvMessages,
	...wifiMessages,
};

export function messageFor(error: AppError): string {
	return MESSAGES[error.type];
}
