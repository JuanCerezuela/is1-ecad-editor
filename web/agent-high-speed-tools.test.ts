// Unit test of the agent's high-speed design tools (agent-high-speed-tools.ts): each tool asks the
// engine for its operation with the arguments as the engine takes them, refuses outside the board
// editor, asks the user before a change without undo (and changes nothing when declined), and returns
// the engine's answer without its bookkeeping.
//   node --test --import tsx scripts/is1-ecad/web/agent-high-speed-tools.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { HIGH_SPEED_ACTIONS, highSpeedTools, type HighSpeedTool } from "./agent-high-speed-tools.ts";

type Call = { app: string; op: string; args: Record<string, unknown> };

function harness(opts: { app?: string; yes?: boolean; answer?: Record<string, unknown> } = {}) {
  const calls: Call[] = [];
  const asked: string[] = [];
  const tools = highSpeedTools({
    engine: async (app, op, args) => {
      calls.push({ app, op, args });
      return { status: "done", kicad_version: "10.0.9", kind: op, ...(opts.answer ?? {}) };
    },
    need: (app, what) => {
      if ((opts.app ?? "pcbnew") !== app) throw new Error(`${what} runs in the board editor`);
    },
    confirm: (m) => {
      asked.push(m);
      return opts.yes ?? true;
    },
  });
  const tool = (name: string) => tools.find((t) => t.name === name) as HighSpeedTool;
  return { calls, asked, tool };
}

test("every action of the group has its tool, with the effect its name says", () => {
  const { tool } = harness();
  for (const [action, name] of Object.entries(HIGH_SPEED_ACTIONS)) {
    const t = tool(name);
    assert.ok(t, `${action} → ${name}`);
    assert.equal(t.effect, /^(impedance_profiles|signal_chains)$/.test(action) ? "read" : "change", name);
    assert.equal((t.input_schema as { additionalProperties: boolean }).additionalProperties, false, `${name}: a closed schema`);
  }
});

test("ecad_impedance_profiles reads the profiles (with results unless asked not to), no confirmation", async () => {
  const h = harness({ answer: { profiles: [{ name: "USB 90R" }] } });
  const r = (await h.tool("ecad_impedance_profiles").run({ name: "USB 90R", results: false })) as Record<string, unknown>;
  assert.deepEqual(h.calls, [{ app: "pcbnew", op: "impedance_profiles", args: { name: "USB 90R", results: false } }]);
  assert.deepEqual(r, { kind: "impedance_profiles", profiles: [{ name: "USB 90R" }] }, "no status, no kicad_version");
  assert.equal(h.asked.length, 0);
});

test("ecad_impedance_profile_set: the user confirms; type, target, roughness, rows, Calculate and net classes reach the engine", async () => {
  const h = harness({ answer: { profile: { name: "USB 90R" } } });
  await h.tool("ecad_impedance_profile_set").run({
    name: "USB 90R", type: "differential", target: 90, loss_frequency_ghz: 2, roughness_model: "huray",
    rows: [{ layer: "F.Cu", bottom_reference: "In1.Cu", width: 0.2, gap: 0.15, copper_foil: "hvlp", bogus: 1 }, "junk"],
    calculate: true, net_classes: ["USB"],
  });
  assert.equal(h.asked.length, 1);
  assert.match(h.asked[0]!, /calculate and change the impedance profile "USB 90R" and assign it to USB/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]!.op, "impedance_profile_set");
  assert.deepEqual(h.calls[0]!.args, {
    name: "USB 90R", type: "differential", target: 90, loss_frequency_ghz: 2, roughness_model: "huray",
    rows: [{ layer: "F.Cu", bottom_reference: "In1.Cu", width: 0.2, gap: 0.15, copper_foil: "hvlp" }],
    calculate: true, net_classes: ["USB"],
  });
});

test("ecad_impedance_profile_set: Enable time domain tuning goes on or off as asked, the question says it; left out it stays out", async () => {
  const h = harness();
  const run = (a: Record<string, unknown>) => h.tool("ecad_impedance_profile_set").run({ name: "RF", ...a });
  await run({ time_domain_tuning: true });
  await run({ time_domain_tuning: false, net_classes: ["HS"] });
  await run({ target: 50 });
  await run({ target: 50, time_domain_tuning: "yes" });
  assert.deepEqual(h.calls.map((c) => c.args), [{ name: "RF", time_domain_tuning: true }, { name: "RF", net_classes: ["HS"], time_domain_tuning: false }, { name: "RF", target: 50 }, { name: "RF", target: 50 }]);
  assert.match(h.asked[0]!, /impedance profile "RF", with "Enable time domain tuning" on\. /);
  assert.match(h.asked[1]!, /assign it to HS, with "Enable time domain tuning" off\. /);
  assert.ok(h.asked.slice(2).every((q) => !/time domain/.test(q)));
  assert.match(h.tool("ecad_impedance_profile_set").description, /time_domain_tuning: .*off.*no delay/);
});

test("ecad_impedance_profile_set declined: nothing reaches the engine", async () => {
  const h = harness({ yes: false });
  const r = await h.tool("ecad_impedance_profile_set").run({ name: "RF 50R", target: 50, calculate: true });
  assert.deepEqual(r, { status: "declined", note: "The user declined the change" });
  assert.equal(h.calls.length, 0);
});

test("ecad_impedance_profile_delete asks, then deletes by name", async () => {
  const h = harness();
  await h.tool("ecad_impedance_profile_delete").run({ name: "Old" });
  assert.match(h.asked[0]!, /delete the impedance profile "Old"/);
  assert.deepEqual(h.calls, [{ app: "pcbnew", op: "impedance_profile_delete", args: { name: "Old" } }]);
});

test("ecad_signal_chains lists the chains", async () => {
  const h = harness({ answer: { chains: [{ name: "TX_A", routed_length_mm: 56.8 }] } });
  const r = (await h.tool("ecad_signal_chains").run({})) as { chains: unknown[] };
  assert.equal(r.chains.length, 1);
  assert.deepEqual(h.calls, [{ app: "pcbnew", op: "signal_chains", args: {} }]);
  assert.equal(h.asked.length, 0);
});

test("ecad_signal_chain_create makes the chain of a net after the user's yes; notes come back", async () => {
  const h = harness({ answer: { chains: [{ name: "USB_D+" }, { name: "USB_D-" }], notes: "The chain stops at J1 pin 2" } });
  const r = (await h.tool("ecad_signal_chain_create").run({ net: "/USB_D+" })) as Record<string, unknown>;
  assert.match(h.asked[0]!, /signal chain of net \/USB_D\+/);
  assert.deepEqual(h.calls, [{ app: "pcbnew", op: "signal_chain_create", args: { net: "/USB_D+" } }]);
  assert.equal(r.notes, "The chain stops at J1 pin 2");
});

test("ecad_signal_chain_set: numbers, null clears a limit or the group, left-out keys stay out", async () => {
  const h = harness();
  await h.tool("ecad_signal_chain_set").run({ name: "TX_A", limit: "length", max: 40, min: null, group: null, tolerance: 0.5 });
  assert.deepEqual(h.calls[0]!.args, { name: "TX_A", limit: "length", max: 40, min: null, group: null, tolerance: 0.5 });
  await h.tool("ecad_signal_chain_set").run({ name: "TX_A", new_name: "TX", group: "USB" });
  assert.deepEqual(h.calls[1]!.args, { name: "TX_A", new_name: "TX", group: "USB" });
});

test("ecad_signal_chain_delete asks, then deletes by name", async () => {
  const h = harness();
  await h.tool("ecad_signal_chain_delete").run({ name: "TX_A" });
  assert.match(h.asked[0]!, /delete signal chain TX_A/);
  assert.deepEqual(h.calls, [{ app: "pcbnew", op: "signal_chain_delete", args: { name: "TX_A" } }]);
});

test("every tool refuses outside the board editor, before asking or calling", async () => {
  for (const name of Object.values(HIGH_SPEED_ACTIONS)) {
    const h = harness({ app: "eeschema" });
    await assert.rejects(() => h.tool(name).run({ name: "x", net: "x" }), /board editor/, name);
    assert.equal(h.calls.length + h.asked.length, 0, name);
  }
});
