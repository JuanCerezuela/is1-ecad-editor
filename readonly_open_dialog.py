# iS1 ECAD Editor: a read-only view whose open stops on one of KiCad's message boxes ("An error was
# found when loading the schematic that has been automatically fixed", a format question, ...).
# The read-only lock queues behind the open, and the boot overlay stayed over the box until the
# lock gave up after 30 s ("read-only lock did not apply": the editor stopped). Now, while such a
# dialog is up, the overlay steps aside so it can be answered, and the lock waits for it; the 30 s
# count only runs while no dialog is up. Used by rebrand.py (EDITS: path under web/standalone/src,
# old, new).
EDITS = [
    ("src/wasm/open-flow.ts",
     'function inputDialogVisible(win: ToolWindow): boolean {\n',
     '/** iS1: a dialog waiting for the user is up (the read-only lock waits for it, WasmTool.tsx). */\n'
     'export const is1InputDialogUp = (win: ToolWindow): boolean => inputDialogVisible(win);\n\n'
     'function inputDialogVisible(win: ToolWindow): boolean {\n'),
    ("src/components/WasmTool.tsx",
     'import { waitForEditorFrame } from "@/wasm/open-flow";',
     'import { waitForEditorFrame, is1InputDialogUp } from "@/wasm/open-flow";'),
    ("src/components/WasmTool.tsx",
     '  const [status, setStatus] = React.useState("Loading tool…");\n',
     '  const [status, setStatus] = React.useState("Loading tool…");\n'
     '  // iS1: a read-only view\'s open waits on a KiCad dialog: the boot overlay steps aside for it.\n'
     '  const [is1OpenDialog, setIs1OpenDialog] = React.useState(false);\n'),
    ("src/components/WasmTool.tsx",
     '      {!ready && (\n',
     '      {!ready && !is1OpenDialog && (\n'),
    ("src/components/WasmTool.tsx",
     '''            const applied = await Promise.race([
              Promise.resolve(setRo(true)),
              new Promise<never>((_, reject) =>
                setTimeout(
                  () => reject(new Error("read-only lock did not apply")),
                  30_000,
                ),
              ),
            ]);
''',
     '''            // iS1: the open may be waiting on one of KiCad's dialogs (a message box from the
            // load): it is shown above the boot overlay and answered first; the 30 s give-up
            // counts only the time no such dialog is up.
            let lockDone = false;
            const lockCall = Promise.resolve(setRo(true)).finally(() => {
              lockDone = true;
            });
            lockCall.catch(() => undefined);
            for (let quiet = 0; !lockDone; ) {
              await new Promise((r) => setTimeout(r, 250));
              if (lockDone) break;
              const up = is1InputDialogUp(win);
              setIs1OpenDialog(up);
              quiet = up ? 0 : quiet + 250;
              if (quiet >= 30_000) {
                setIs1OpenDialog(false);
                throw new Error("read-only lock did not apply");
              }
            }
            setIs1OpenDialog(false);
            const applied = await lockCall;
'''),
]
