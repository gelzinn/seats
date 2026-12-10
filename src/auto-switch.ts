import { listSeatDirs } from "./lib.ts";
import { seatSources } from "./providers/index.ts";
import { readConfig, writeConfig } from "./store.ts";
import type { Seat } from "./types.ts";

/** Tools whose seats auto-switch can check before a launch: those seats can launch and read the usage of. */
export const autoSwitchSources = () =>
  seatSources.filter((source) => source.kind === "cli" && source.binary && source.configDirEnv && source.usage);

/** Every seat of those tools, by id (`claude:work`), signed in or not, read from their folders alone. */
export function autoSwitchSeatIds(home: string): string[] {
  return autoSwitchSources().flatMap((source) =>
    listSeatDirs(source.id, home)
      .map((item) => `${source.id}:${item.slug}`)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  );
}

/** The seats left out of auto-switch (`noAutoSwitch` in `config.json`). */
export function keptOutOfAutoSwitch(home: string): Set<string> {
  const ids = readConfig(home).noAutoSwitch;
  return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
}

/** Saves the seats left out of auto-switch; with none, the key goes. */
export function setKeptOutOfAutoSwitch(home: string, ids: Iterable<string>): void {
  const sorted = [...new Set(ids)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  writeConfig(home, { ...readConfig(home), noAutoSwitch: sorted.length > 0 ? sorted : undefined });
}

/** A renamed seat stays out of auto-switch under its new id. */
export function renameInAutoSwitch(home: string, from: string, to: string): void {
  const ids = keptOutOfAutoSwitch(home);
  if (!ids.delete(from)) return;
  ids.add(to);
  setKeptOutOfAutoSwitch(home, ids);
}

type Launch = { home: string; start: Seat; seats: Seat[] | (() => Promise<Seat[]>); autoSwitch: boolean };

/**
 * One launch without the seats left out of auto-switch. They are never
 * switched to, and a launch that starts on one runs as with auto-switch off:
 * no usage check and no limit hook, so its conversation never leaves that seat.
 */
export function withoutKeptOut<T extends Launch>(launch: T): T {
  if (!launch.autoSwitch) return launch;
  const out = keptOutOfAutoSwitch(launch.home);
  if (out.size === 0) return launch;
  if (out.has(launch.start.id)) return { ...launch, autoSwitch: false };
  const keep = (seats: Seat[]) => seats.filter((seat) => !out.has(seat.id));
  const { seats } = launch;
  return { ...launch, seats: Array.isArray(seats) ? keep(seats) : async () => keep(await seats()) };
}
