// iS1 ECAD Editor: the demo jail inside the editor (iS1 PDM's demo visitors, server/src/demoJail.ts
// and demoJailClient.ts in iS1 PDM Web). Copied to web/standalone/src/lib/is1-demo-lock.ts by
// scripts/is1-ecad/rebrand.py.
//
// The PDM's jail script runs first in a demo visitor's editor page and sets
// `window.is1Policy = { exports: false, saves: false, demo: true }` (it also refuses every way a
// file leaves the page, whatever asks). With that policy the host bridge (host-bridge.ts)
//   - refuses "download" (the files as the editor holds them) with "Export isn't available in the
//     demo";
//   - publishes no agent tool that returns a file's content or makes output files (the KiCad text of
//     items and sheets, the project's own library items, every output and export, the Specctra
//     DSN), refuses calls to them, and drops any files from a result.
// Without the policy (every signed-in user) nothing changes.

export const DEMO_NOTICE = "Export isn't available in the demo";

/** Whether the page runs in the demo jail (the PDM's jail script set the policy). */
export function demoLocked(w: unknown = typeof window === "undefined" ? undefined : window): boolean {
  const p = (w as { is1Policy?: { exports?: unknown } } | undefined)?.is1Policy;
  return !!p && p.exports === false;
}

/**
 * Agent tools kept out of the demo: whole groups, and actions of groups (group tool → actions),
 * and report tools by name. They return a file's content or make files.
 */
export const DEMO_HIDDEN_GROUPS = new Set(["ecad_outputs"]);
export const DEMO_HIDDEN_ACTIONS: Record<string, string[]> = {
  ecad_inspect: ["read_items", "get_items", "sheet_items"],
  ecad_board: ["export_dsn"],
  ecad_library: ["library_item", "library_save", "library_create"],
};
export const DEMO_HIDDEN_TOOLS = new Set([
  "ecad_schematic_read",
  // The flat names of the above (a build that publishes flat tools, or a call by flat name).
  "ecad_read_items", "ecad_get_items", "ecad_sheet_items", "ecad_export", "ecad_export_file", "ecad_export_plot",
  "ecad_export_positions", "ecad_export_fabrication", "ecad_export_step", "ecad_netlist", "ecad_bom", "ecad_export_dsn",
  "ecad_library_item", "ecad_library_save", "ecad_library_create",
]);

interface Spec {
  name: string;
  description: string;
  input_schema: object;
  actions: Record<string, unknown>;
}

/** The tool list a demo session publishes: the hidden tools and actions left out. */
export function demoToolSpecs<T extends Spec>(specs: T[]): T[] {
  return specs
    .filter((s) => !DEMO_HIDDEN_GROUPS.has(s.name) && !DEMO_HIDDEN_TOOLS.has(s.name))
    .map((s) => {
      const hide = DEMO_HIDDEN_ACTIONS[s.name];
      if (!hide) return s;
      const actions = Object.fromEntries(Object.entries(s.actions).filter(([a]) => !hide.includes(a)));
      const schema = s.input_schema as { properties?: Record<string, unknown> & { action?: { enum?: string[] } } };
      const action = schema.properties?.action;
      return {
        ...s,
        actions: actions as T["actions"],
        description: s.description
          .split("\n")
          .filter((line) => !hide.some((a) => line.startsWith(`- ${a} (`)))
          .join("\n"),
        input_schema: action?.enum ? { ...schema, properties: { ...schema.properties, action: { ...action, enum: action.enum.filter((a) => !hide.includes(a)) } } } : schema,
      } as T;
    });
}

/** Why a demo session may not call `tool` with `args` (a hidden tool or action), or null. */
export function demoRefusal(tool: string, args: unknown): string | null {
  if (DEMO_HIDDEN_GROUPS.has(tool) || DEMO_HIDDEN_TOOLS.has(tool)) return DEMO_NOTICE;
  const action = args && typeof args === "object" ? (args as { action?: unknown }).action : undefined;
  if (typeof action === "string" && DEMO_HIDDEN_ACTIONS[tool]?.includes(action)) return DEMO_NOTICE;
  // ecad_help describing a hidden tool: its schema is no file, but there is nothing to call.
  return null;
}
