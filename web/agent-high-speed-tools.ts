// iS1 ECAD Editor: the agent's high-speed design tools: impedance profiles (Board Setup › Impedance
// Profiles, with the field solver's Calculate) and signal chains (Board Setup › Signal Chains, Route ›
// Create Signal Chain). Copied to web/standalone/src/lib/agent-high-speed-tools.ts by
// scripts/is1-ecad/rebrand.py; agent-engine-tools.ts adds them to its ENGINE_TOOLS and agent-tools.ts
// groups them as ecad_high_speed.
//
// The engine side is patches/pcbjam/0012-is1-agent-high-speed.patch (wasm/bindings/is1_agent_pcb3.h:
// impedance_profiles, impedance_profile_set, impedance_profile_delete, signal_chains,
// signal_chain_create, signal_chain_set, signal_chain_delete). Like Board Setup, profile and chain
// changes have no undo step: the user confirms each one. Lengths in mm, delays in ps, impedances in ohm.

type Args = Record<string, unknown>;
type Json = Record<string, unknown>;
type App = "pcbnew" | "eeschema";

export interface HighSpeedDeps {
  /** One engine operation (agent-engine-tools.ts's engine()). */
  engine(app: App, op: string, args: Json, timeoutMs?: number): Promise<Json>;
  /** Throws a sentence when the open editor is not `app`. */
  need(app: App, what: string): void;
  /** The user's yes to a change without undo (window.confirm in the editor). */
  confirm(message: string): boolean;
}

export interface HighSpeedTool {
  name: string;
  description: string;
  input_schema: object;
  effect: "read" | "change";
  run: (a: Args) => Promise<unknown>;
}

const S = {
  str: (description: string) => ({ type: "string", description }),
  num: (description: string) => ({ type: "number", description }),
  bool: (description: string) => ({ type: "boolean", description }),
  strs: (description: string) => ({ type: "array", items: { type: "string" }, description }),
};
const obj = (properties: Record<string, object>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
/** A limit: a number, or null to clear it. */
const limit = (v: unknown) => (v === null ? null : num(v));
const given = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

export const FOILS = ["smooth", "std", "rtf", "vlp", "hvlp"] as const;
export const ROUGHNESS_MODELS = ["smooth", "hammerstad", "huray"] as const;

const ROW = obj({
  layer: S.str("Signal layer, e.g. \"F.Cu\""),
  top_reference: S.str("Reference layer above (\"\" or \"none\": none)"),
  bottom_reference: S.str("Reference layer below (\"\" or \"none\": none)"),
  width: S.num("Track width, mm (0 or left out: Calculate sizes it)"),
  gap: S.num("Differential pair gap, mm"),
  coplanar_gap: S.num("Gap to copper on the same layer, mm (coplanar line; left out: none)"),
  copper_foil: { type: "string", enum: [...FOILS], description: "The layer's copper foil for the roughness: smooth, std (standard ED), rtf, vlp, hvlp" },
}, ["layer"]);

/** The rows as the engine takes them (only known keys, numbers as numbers). */
function rows(v: unknown): Json[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.filter((r): r is Args => !!r && typeof r === "object").map((r) => given({
    layer: str(r.layer), top_reference: str(r.top_reference), bottom_reference: str(r.bottom_reference),
    width: num(r.width), gap: num(r.gap), coplanar_gap: num(r.coplanar_gap), copper_foil: str(r.copper_foil),
  }));
}

/** Without the engine's bookkeeping. */
function plain(r: Json): Json {
  const { status: _s, kicad_version: _k, ...rest } = r;
  return rest;
}

const declined = { status: "declined", note: "The user declined the change" };

export function highSpeedTools(d: HighSpeedDeps): HighSpeedTool[] {
  return [
    {
      name: "ecad_impedance_profiles", effect: "read",
      description: "Board: the impedance profiles of Board Setup › Impedance Profiles: per profile its type (single/differential), target impedance (ohm), loss frequency (GHz), roughness model (smooth, hammerstad, huray) and rows per signal layer (references above/below, width, gap, coplanar gap mm, copper foil, unit delay ps/cm) with the field solver's result on the board's stackup (impedance, effective Dk, total, conductor and dielectric loss dB/m, roughness factor), and the net classes using it; also the board's copper layers.",
      input_schema: obj({ name: S.str("Only this profile"), results: S.bool("With the field solver's results (default true; false is faster)") }),
      run: async (a) => {
        d.need("pcbnew", "Impedance profiles");
        return plain(await d.engine("pcbnew", "impedance_profiles", given({ name: str(a.name), results: bool(a.results) }), 180_000));
      },
    },
    {
      name: "ecad_impedance_profile_set", effect: "change",
      description: "Board: create or change an impedance profile (Board Setup › Impedance Profiles): type single|differential, target (ohm), loss_frequency_ghz, roughness_model (smooth, hammerstad = Hammerstad-Jensen, huray = Huray cannonball), rows (the whole list: [{layer, top_reference, bottom_reference, width, gap, coplanar_gap, copper_foil}]), calculate: true = Calculate All (the field solver sizes every row's width, a pair's gap kept or started from the height, and the unit delay; a profile without rows first gets one row per copper layer referenced to its neighbours: change or remove plane layers' rows afterwards), net_classes: net classes that get this profile (DRC then checks their tracks' widths), time_domain_tuning: Enable time domain tuning (while it is off, as in a new profile, the profile gives no delay and DRC counts 0 ps for signal chains limited by delay), new_name to rename. NO undo step (as Board Setup); the user confirms. Read ecad_impedance_profiles first.",
      input_schema: obj({
        name: S.str("The profile's name (created when new)"), new_name: S.str("Rename it"),
        type: { type: "string", enum: ["single", "differential"] }, target: S.num("Target impedance, ohm (Z0 or Zdiff)"),
        loss_frequency_ghz: S.num("Frequency of the loss figures, GHz (default 1)"),
        roughness_model: { type: "string", enum: [...ROUGHNESS_MODELS], description: "Copper roughness in the conductor loss" },
        rows: { type: "array", items: ROW, description: "Every row of the profile (replaces the rows)" },
        calculate: S.bool("Calculate All for the target (default false)"),
        net_classes: S.strs("Net classes that get this profile, e.g. [\"USB\"]"),
        time_domain_tuning: S.bool("Enable time domain tuning: the rows' delays count (left out: a new profile has it off, another keeps its setting)"),
      }, ["name"]),
      run: async (a) => {
        d.need("pcbnew", "Impedance profiles");
        const name = str(a.name) ?? "";
        const tuning = bool(a.time_domain_tuning);
        if (!d.confirm(`The agent asks to ${a.calculate ? "calculate and " : ""}change the impedance profile "${name}"${strs(a.net_classes)?.length ? ` and assign it to ${strs(a.net_classes)!.join(", ")}` : ""}${tuning === undefined ? "" : `, with "Enable time domain tuning" ${tuning ? "on" : "off"}`}. Board Setup changes cannot be undone with Ctrl+Z. Allow it?`)) return declined;
        return plain(await d.engine("pcbnew", "impedance_profile_set", given({
          name, new_name: str(a.new_name), type: str(a.type), target: num(a.target), loss_frequency_ghz: num(a.loss_frequency_ghz),
          roughness_model: str(a.roughness_model), rows: rows(a.rows), calculate: bool(a.calculate), net_classes: strs(a.net_classes), time_domain_tuning: tuning,
        }), 300_000));
      },
    },
    {
      name: "ecad_impedance_profile_delete", effect: "change",
      description: "Board: delete an impedance profile; net classes using it lose it. NO undo step; the user confirms.",
      input_schema: obj({ name: S.str("The profile's name") }, ["name"]),
      run: async (a) => {
        d.need("pcbnew", "Impedance profiles");
        if (!d.confirm(`The agent asks to delete the impedance profile "${str(a.name) ?? ""}". Board Setup changes cannot be undone with Ctrl+Z. Allow it?`)) return declined;
        return plain(await d.engine("pcbnew", "impedance_profile_delete", { name: str(a.name) ?? "" }));
      },
    },
    {
      name: "ecad_signal_chains", effect: "read",
      description: "Board: the signal chains (Board Setup › Signal Chains): each chain's nets from driver to receiver (a net of another board of the project as \"other.kicad_pcb:NET\"), series parts and mated connectors (\"J3↔other.kicad_pcb:J1\"), limit (length mm or delay ps), min, max, match group and tolerance, and its routed length and delay now.",
      input_schema: obj({}),
      run: async () => {
        d.need("pcbnew", "Signal chains");
        return plain(await d.engine("pcbnew", "signal_chains", {}));
      },
    },
    {
      name: "ecad_signal_chain_create", effect: "change",
      description: "Board: make the signal chain of a net (Route › Create Signal Chain): followed through 2-pin series parts (resistors, AC-coupling capacitors) and through connectors whose mate is known (footprint field Mate), never into supply or ground nets, driver first; a net of a differential pair gives both chains in one match group. A chain of the same nets is replaced. notes say where a chain stopped at a connector and why. NO undo step; the user confirms. Then set limits with ecad_signal_chain_set.",
      input_schema: obj({ net: S.str("A net of the signal, e.g. \"/USB_D+\"") }, ["net"]),
      run: async (a) => {
        d.need("pcbnew", "Signal chains");
        if (!d.confirm(`The agent asks to create the signal chain of net ${str(a.net) ?? ""}. Board Setup changes cannot be undone with Ctrl+Z. Allow it?`)) return declined;
        return plain(await d.engine("pcbnew", "signal_chain_create", { net: str(a.net) ?? "" }));
      },
    },
    {
      name: "ecad_signal_chain_set", effect: "change",
      description: "Board: change a signal chain's limits: limit length|delay (switching clears the values), min and max (mm, or ps for delay; 0 or null: none), group (match group; null: none) and tolerance (the allowed skew in the group), new_name. DRC checks them (ecad_drc). NO undo step; the user confirms.",
      input_schema: obj({
        name: S.str("The chain's name"), new_name: S.str("Rename it"),
        limit: { type: "string", enum: ["length", "delay"] },
        min: { type: ["number", "null"], description: "Minimum, mm or ps (null: none)" },
        max: { type: ["number", "null"], description: "Maximum, mm or ps (null: none)" },
        group: { type: ["string", "null"], description: "Match group (null: none)" },
        tolerance: { type: ["number", "null"], description: "Allowed skew in the group, mm or ps (null: none)" },
      }, ["name"]),
      run: async (a) => {
        d.need("pcbnew", "Signal chains");
        if (!d.confirm(`The agent asks to change the limits of signal chain ${str(a.name) ?? ""}. Board Setup changes cannot be undone with Ctrl+Z. Allow it?`)) return declined;
        return plain(await d.engine("pcbnew", "signal_chain_set", given({
          name: str(a.name) ?? "", new_name: str(a.new_name), limit: str(a.limit),
          min: limit(a.min), max: limit(a.max), tolerance: limit(a.tolerance),
          group: a.group === null ? null : str(a.group),
        })));
      },
    },
    {
      name: "ecad_signal_chain_delete", effect: "change",
      description: "Board: delete a signal chain (its nets stay). NO undo step; the user confirms.",
      input_schema: obj({ name: S.str("The chain's name") }, ["name"]),
      run: async (a) => {
        d.need("pcbnew", "Signal chains");
        if (!d.confirm(`The agent asks to delete signal chain ${str(a.name) ?? ""}. Board Setup changes cannot be undone with Ctrl+Z. Allow it?`)) return declined;
        return plain(await d.engine("pcbnew", "signal_chain_delete", { name: str(a.name) ?? "" }));
      },
    },
  ];
}

/** The group tool's actions (agent-tools.ts's GROUPS entry ecad_high_speed): action → flat tool. */
export const HIGH_SPEED_ACTIONS: Record<string, string> = {
  impedance_profiles: "ecad_impedance_profiles",
  impedance_profile_set: "ecad_impedance_profile_set",
  impedance_profile_delete: "ecad_impedance_profile_delete",
  signal_chains: "ecad_signal_chains",
  signal_chain_create: "ecad_signal_chain_create",
  signal_chain_set: "ecad_signal_chain_set",
  signal_chain_delete: "ecad_signal_chain_delete",
};
