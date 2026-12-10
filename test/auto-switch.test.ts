import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { withoutKeptOut } from "../src/auto-switch.ts";
import { writeConfig } from "../src/store.ts";
import type { Seat } from "../src/types.ts";
import { tempHome } from "./helpers/temp-home.ts";

let env: ReturnType<typeof tempHome>;
beforeEach(() => (env = tempHome()));
afterEach(() => env.cleanup());

const seat = (slug: string): Seat => ({
  id: `claude:${slug}`,
  source: "claude",
  provider: "claude",
  kind: "cli",
  label: slug,
  dir: join(env.home, ".config/seats/claude", slug),
  signedIn: true,
});

describe("withoutKeptOut", () => {
  test("changes nothing when no seat is left out, or when auto-switch is off", () => {
    const launch = { home: env.home, start: seat("work"), seats: [seat("work"), seat("personal")], autoSwitch: true };
    expect(withoutKeptOut(launch)).toBe(launch);
    writeConfig(env.home, { noAutoSwitch: ["claude:personal"] });
    const off = { ...launch, autoSwitch: false };
    expect(withoutKeptOut(off)).toBe(off);
  });

  test("takes the seats left out off the list, also one discovered later", async () => {
    writeConfig(env.home, { noAutoSwitch: ["claude:personal"] });
    const all = [seat("work"), seat("personal"), seat("spare")];
    const listed = withoutKeptOut({ home: env.home, start: all[0]!, seats: all, autoSwitch: true });
    expect((listed.seats as Seat[]).map((item) => item.id)).toEqual(["claude:work", "claude:spare"]);
    const later = withoutKeptOut({ home: env.home, start: all[0]!, seats: async () => all, autoSwitch: true });
    expect((await (later.seats as () => Promise<Seat[]>)()).map((item) => item.id)).toEqual([
      "claude:work",
      "claude:spare",
    ]);
  });

  test("turns auto-switch off for a launch that starts on a seat left out", () => {
    writeConfig(env.home, { noAutoSwitch: ["claude:personal"] });
    const launch = withoutKeptOut({
      home: env.home,
      start: seat("personal"),
      seats: [seat("work"), seat("personal")],
      autoSwitch: true as boolean,
    });
    expect(launch.autoSwitch).toBe(false);
  });
});
