import * as p from "@clack/prompts";
import pc from "picocolors";
import { autoSwitchSeatIds, keptOutOfAutoSwitch, setKeptOutOfAutoSwitch } from "../auto-switch.ts";
import { configFile, readConfig, writeConfig } from "../store.ts";
import { discoverWithSpinner } from "./list.ts";
import { cancelIfNeeded, tilde } from "./ui.ts";

const listed = (ids: string[]) => ids.join(", ");

/**
 * `seats auto-switch exclude|include <seat-id>…`: leaves seats out of
 * auto-switch, or lets it use them again. A seat id that names no seat is
 * refused, so a typo never leaves the seat meant unprotected.
 */
export function changeKeptOut(home: string, mode: "exclude" | "include", ids: string[]): void {
  if (ids.length === 0) throw new Error(`Name the seat, e.g. seats auto-switch ${mode} claude:work. See seats list.`);
  const out = keptOutOfAutoSwitch(home);
  if (mode === "exclude") {
    const known = new Set(autoSwitchSeatIds(home));
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length > 0)
      throw new Error(`There's no ${listed(unknown)} seat of a tool auto-switch works with. See seats list.`);
    for (const id of ids) out.add(id);
  } else {
    const kept = ids.filter((id) => !out.has(id));
    if (kept.length > 0)
      throw new Error(`${listed(kept)} ${kept.length === 1 ? "isn't" : "aren't"} left out of auto-switch.`);
    for (const id of ids) out.delete(id);
  }
  setKeptOutOfAutoSwitch(home, out);
}

/** For the status: the seats left out, and any id that names no seat now. */
export function keptOutNote(home: string): string {
  const out = [...keptOutOfAutoSwitch(home)];
  if (out.length === 0) return "";
  const known = new Set(autoSwitchSeatIds(home));
  return ` It never switches to or from ${listed(out.map((id) => (known.has(id) ? id : `${id} (no such seat now)`)))}.`;
}

/**
 * `seats auto-switch` in a terminal: pick the seats auto-switch can use, with
 * each account's email, then turn it on if it's off.
 */
export async function autoSwitchMenu(home: string): Promise<void> {
  const ids = autoSwitchSeatIds(home);
  const signedIn = await discoverWithSpinner("cli", undefined, { allowNone: true });
  if (ids.length === 0) {
    p.log.warn("No Claude Code or Codex seat yet. Add one with seats add.");
    return;
  }
  const out = keptOutOfAutoSwitch(home);
  const emailOf = (id: string) => signedIn.find((seat) => seat.id === id)?.email;
  const picked = await p.multiselect({
    message: "Which seats can auto-switch use?",
    options: ids.map((id) => ({ value: id, label: id, hint: emailOf(id) ?? "signed out" })),
    initialValues: ids.filter((id) => !out.has(id)),
    required: false,
  });
  cancelIfNeeded<string[]>(picked);
  // Ids that name no seat now aren't listed; they stay out, in case that seat comes back.
  const stale = [...out].filter((id) => !ids.includes(id));
  setKeptOutOfAutoSwitch(home, [...stale, ...ids.filter((id) => !picked.includes(id))]);

  const config = readConfig(home);
  if (!config.autoSwitch) {
    const on = await p.confirm({ message: "Auto-switch is off. Turn it on?", initialValue: true });
    cancelIfNeeded(on);
    if (on) writeConfig(home, { ...config, autoSwitch: true });
  }
  p.outro(pc.dim(`Saved in ${tilde(configFile(home))}`));
}
