// The engine tests' helper: the content of a file one of our KiCad patches creates.
import assert from "node:assert/strict";

/** The content of a file the patch creates (a new file: one hunk of added lines). */
export function newFileFromPatch(patch: string, file: string): string {
  const start = patch.indexOf(`diff --git a/${file} b/${file}\n`);
  assert.ok(start >= 0, `${file} is not in the patch`);
  const next = patch.indexOf("\ndiff --git ", start + 1);
  const body = patch.slice(start, next < 0 ? undefined : next + 1).split("\n");
  assert.ok(body.some((l) => l === "new file mode 100644"), `${file}: a new file in the patch`);
  const hunk = body.findIndex((l) => l.startsWith("@@ -0,0 +1"));
  assert.ok(hunk > 0, `${file}: its hunk`);
  const lines = body.slice(hunk + 1).filter((l, i, a) => !(i === a.length - 1 && l === ""));
  assert.ok(lines.every((l) => l.startsWith("+") || l === "\\ No newline at end of file"), `${file}: only added lines`);
  return lines.filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join("\n") + "\n";
}

/** The lines of a file as the patch leaves them, as far as its hunks show them (context and added lines, hunk after hunk). */
export function patchedLines(patch: string, file: string): string[] {
  const start = patch.indexOf(`diff --git a/${file} b/${file}\n`);
  assert.ok(start >= 0, `${file} is not in the patch`);
  const next = patch.indexOf("\ndiff --git ", start + 1);
  const body = patch.slice(start, next < 0 ? undefined : next + 1).split("\n");
  return body.slice(body.findIndex((l) => l.startsWith("@@ ")))
    .filter((l) => l.startsWith("+") || l.startsWith(" "))
    .map((l) => l.slice(1));
}
