// The door-health read (does every configured lock work right now, and how
// full is its battery?) with its short-lived cache, for the board's
// Diagnostics tab.
//
// No "use node": the door provider is a pure fetch client and actions may
// fetch in the default Convex runtime.
import { type Infer, v } from "convex/values";

import { internal } from "./_generated/api";
import { internalQuery } from "./_generated/server";
import { type LockStatus } from "./lib/doorProvider.ts";
import { doorProvider } from "./lib/doorProviderEnv.ts";
import { can, internalMutation } from "./lib/functions.ts";
import { unwrap } from "./lib/result.ts";
import { lockBattery, lockCondition } from "./schema.ts";

/** A lock the provider cannot reach right now. */
type UnavailableLock = Pick<LockStatus, "lockId" | "name" | "serverState">;

/** `unresponsive`: the provider says online, but the door did not move for the
 *  app's last commands. `battery` only for a lock that is `online`: any other
 *  lock's battery is an old reading. */
type DoorHealthLock = Omit<LockStatus, "slot"> & {
	condition: Infer<typeof lockCondition>;
};

/** One reading of every configured lock, as cached. */
type DoorHealthReading = {
	configured: number;
	unavailable: UnavailableLock[];
	locks: DoorHealthLock[];
};

/**
 * Whether every configured lock works right now, for the Space page's
 * Diagnostics tab. `tone` is `error` as soon as one does not.
 */
type DoorHealthResult = DoorHealthReading & { tone: "neutral" | "error" };

/** How long a door-health reading is served from cache before the provider is
 *  asked again. Half the Diagnostics card's one-minute poll, so a reading on
 *  screen is at most ~90 seconds old, while the provider still gets at most
 *  ~two reads a minute however many board members have the tab open — which
 *  keeps it from rate-limiting (429). */
const HEALTH_TTL_MS = 30_000;

const HEALTH_CACHE_KEY = "doors";

function conditionOf(
	lock: LockStatus,
	unresponsive: ReadonlySet<string>
): DoorHealthLock["condition"] {
	if (!lock.online) return "offline";
	return unresponsive.has(lock.lockId) ? "unresponsive" : "online";
}

function healthLock(
	lock: LockStatus,
	unresponsive: ReadonlySet<string>
): DoorHealthLock {
	const { lockId, name, online, serverState, battery } = lock;
	const condition = conditionOf(lock, unresponsive);
	return {
		lockId,
		name,
		online,
		serverState,
		condition,
		...(condition === "online" && battery && { battery }),
	};
}

function withTone(reading: DoorHealthReading): DoorHealthResult {
	const isWorking = reading.locks.every(
		(lock) => lock.condition === "online"
	);
	return { ...reading, tone: isWorking ? "neutral" : "error" };
}

/** The cached reading, but only if it is newer than `freshSince`; else null so
 *  the action knows to refetch. */
export const readDoorHealthCache = internalQuery({
	args: { freshSince: v.number() },
	handler: async (
		context,
		{ freshSince }
	): Promise<DoorHealthReading | null> => {
		const row = await context.db
			.query("doorHealthCache")
			.withIndex("by_key", (range) => range.eq("key", HEALTH_CACHE_KEY))
			.unique();
		if (!row || row.checkedAt < freshSince || row.locks === undefined)
			return null;
		// A row cached before locks had a condition is a cache miss too.
		const locks = row.locks.flatMap(({ condition, ...lock }) =>
			condition === undefined ? [] : [{ ...lock, condition }]
		);
		return locks.length === row.locks.length
			? {
					configured: row.configured,
					unavailable: row.unavailable,
					locks,
				}
			: null;
	},
});

/** Upsert the single cached reading. */
export const writeDoorHealthCache = internalMutation({
	args: {
		configured: v.number(),
		unavailable: v.array(
			v.object({
				lockId: v.string(),
				name: v.string(),
				serverState: v.number(),
			})
		),
		locks: v.array(
			v.object({
				lockId: v.string(),
				name: v.string(),
				online: v.boolean(),
				serverState: v.number(),
				condition: lockCondition,
				battery: v.optional(lockBattery),
			})
		),
		checkedAt: v.number(),
	},
	handler: async (context, args): Promise<void> => {
		const row = await context.db
			.query("doorHealthCache")
			.withIndex("by_key", (range) => range.eq("key", HEALTH_CACHE_KEY))
			.unique();
		await (row
			? context.db.patch(row._id, args)
			: context.db.insert("doorHealthCache", {
					key: HEALTH_CACHE_KEY,
					...args,
				}));
	},
});

export const doorHealth = can("manage")
	.the("Space")
	.asAction({
		args: {},
		handler: async (context): Promise<DoorHealthResult> => {
			// Serve a recent reading rather than fanning a live provider round-trip out
			// per viewer per poll — see the TTL note and the cache table.
			const cached = await context.runQuery(
				internal.doorHealth.readDoorHealthCache,
				{ freshSince: Date.now() - HEALTH_TTL_MS }
			);
			if (cached) return withTone(cached);
			const provider = unwrap(doorProvider({ requireWrites: false }));
			const statuses = unwrap(await provider.readLockStatus());
			const unresponsive = new Set(
				await context.runQuery(
					internal.lockFaults.unresponsiveLockIds,
					{}
				)
			);
			const reading: DoorHealthReading = {
				configured: statuses.length,
				unavailable: statuses
					.filter((lock) => !lock.online)
					.map(({ lockId, name, serverState }) => ({
						lockId,
						name,
						serverState,
					})),
				locks: statuses.map((lock) => healthLock(lock, unresponsive)),
			};
			await context.runMutation(
				internal.doorHealth.writeDoorHealthCache,
				{
					...reading,
					checkedAt: Date.now(),
				}
			);
			return withTone(reading);
		},
	});
