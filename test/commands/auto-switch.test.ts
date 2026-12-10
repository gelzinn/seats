import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { keptOutOfAutoSwitch, renameInAutoSwitch } from "../../src/auto-switch.ts";
import { changeKeptOut, keptOutNote } from "../../src/commands/auto-switch.ts";
import { renameSeat } from "../../src/commands/manage.ts";
import { supervise, type UsageOf } from "../../src/commands/run.ts";
import { seatSourceById } from "../../src/providers/index.ts";
import { readConfig, writeConfig } from "../../src/store.ts";
import type { Seat, Usage } from "../../src/types.ts";
import { tempHome } from "../helpers/temp-home.ts";

let env: ReturnType<typeof tempHome>;
const path = process.env.PATH;
beforeEach(() => (env = tempHome()));
afterEach(() => {
  process.env.PATH = path;
  delete process.env.FAKE_LOG;
  env.cleanup();
});

const seat = (slug: string): Seat => ({
  id: `claude:${slug}`,
  source: "claude",
  provider: "claude",
  kind: "cli",
  label: slug,
  dir: join(env.home, ".config/seats/claude", slug),
  signedIn: true,
});

const at = (usedPercent: number): Usage => ({ windows: [{ name: "five_hour", usedPercent }] });

/** Seat folders on disk, so the commands that read them find these seats. */
const folders = (...slugs: string[]) => {
  for (const slug of slugs) env.write(`.config/seats/claude/${slug}/.claude.json`, "{}");
};

/** A fake `claude` that logs the seat it ran on, its arguments and whether it was supervised. */
function fakeClaude(): string {
  const log = join(env.home, "launches.log");
  const script = env.write(
    "bin/claude",
    `#!/bin/bash
echo "$(basename "$CLAUDE_CONFIG_DIR")|$*|\${SEATS_LIMIT_MARKER:+marker}" >> "$FAKE_LOG"
`,
  );
  chmodSync(script, 0o755);
  process.env.PATH = `${join(env.home, "bin")}:${path}`;
  process.env.FAKE_LOG = log;
  return log;
}

const launches = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);

describe("supervise with a seat left out", () => {
  const claude = seatSourceById("claude");
  const quietly = async (run: () => Promise<number>) => {
    const said = spyOn(console, "error").mockImplementation(() => {});
    try {
      return { code: await run(), said: said.mock.calls.map((call) => String(call[0])).join("\n") };
    } finally {
      said.mockRestore();
    }
  };

  test("never switches to it, even when it's the only seat with room", async () => {
    const log = fakeClaude();
    writeConfig(env.home, { noAutoSwitch: ["claude:personal"] });
    const seats = [seat("work"), seat("personal"), seat("spare")];
    const usageOf: UsageOf = async (item) => (item.id === "claude:personal" ? at(0) : at(100));
    const usable = { "claude:work": at(100), "claude:spare": at(10) } as Record<string, Usage>;

    const skipped = await quietly(() =>
      supervise({
        home: env.home,
        source: claude,
        seats,
        start: seats[0]!,
        args: [],
        autoSwitch: true,
        usageOf: async (item) => usable[item.id] ?? at(0),
      }),
    );
    expect(skipped.code).toBe(0);
    expect(launches(log).map((line) => line.split("|")[0])).toEqual(["spare"]);

    const stopped = await quietly(() =>
      supervise({ home: env.home, source: claude, seats, start: seats[0]!, args: [], autoSwitch: true, usageOf }),
    );
    expect(stopped.code).toBe(1);
    expect(launches(log)).toHaveLength(1);
    // Only the seats it may use count.
    expect(stopped.said).toContain("All 2 seats are at their usage limit.");
  });

  test("runs a launch on it as it is: no usage check, no hook, no move", async () => {
    const log = fakeClaude();
    writeConfig(env.home, { noAutoSwitch: ["claude:personal"] });
    const seats = [seat("work"), seat("personal")];
    let checked = false;
    const code = await supervise({
      home: env.home,
      source: claude,
      seats,
      start: seats[1]!,
      args: ["-c"],
      autoSwitch: true,
      usageOf: async () => {
        checked = true;
        return at(100);
      },
    });
    expect(code).toBe(0);
    expect(checked).toBe(false);
    expect(launches(log)).toEqual(["personal|-c|"]);
  });
});

describe("seats auto-switch exclude / include", () => {
  test("leaves a seat out and lets auto-switch use it again", () => {
    folders("work", "personal");
    changeKeptOut(env.home, "exclude", ["claude:personal"]);
    expect([...keptOutOfAutoSwitch(env.home)]).toEqual(["claude:personal"]);
    expect(keptOutNote(env.home)).toBe(" It never switches to or from claude:personal.");

    changeKeptOut(env.home, "include", ["claude:personal"]);
    expect(readConfig(env.home).noAutoSwitch).toBeUndefined();
    expect(keptOutNote(env.home)).toBe("");
  });

  test("refuses a seat id that names no seat, so a typo never leaves the right one in", () => {
    folders("work");
    expect(() => changeKeptOut(env.home, "exclude", ["claude:wrok"])).toThrow("There's no claude:wrok seat");
    expect(() => changeKeptOut(env.home, "exclude", [])).toThrow("Name the seat");
    expect(() => changeKeptOut(env.home, "include", ["claude:work"])).toThrow("isn't left out of auto-switch");
    expect(readConfig(env.home).noAutoSwitch).toBeUndefined();
  });

  test("keeps a seat that's gone in the list, and says so", () => {
    folders("work");
    writeConfig(env.home, { noAutoSwitch: ["claude:gone"] });
    expect(keptOutNote(env.home)).toBe(" It never switches to or from claude:gone (no such seat now).");
  });

  test("a renamed seat stays out under its new id", () => {
    folders("work", "personal");
    changeKeptOut(env.home, "exclude", ["claude:personal"]);
    renameSeat(env.home, "claude:personal", "private", { processes: () => [] });
    expect([...keptOutOfAutoSwitch(env.home)]).toEqual(["claude:private"]);

    renameInAutoSwitch(env.home, "claude:work", "claude:main");
    expect([...keptOutOfAutoSwitch(env.home)]).toEqual(["claude:private"]);
  });
});
