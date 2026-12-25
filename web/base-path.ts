// iS1 ECAD Editor: the editor is served under a base path (/is1-ecad/). PCBJam builds its hard
// navigations (switching editors, a new file, leaving the editor) as root paths; this puts the
// base in front. Copied to web/standalone/src/lib/base-path.ts by scripts/is1-ecad/rebrand.py.
export function withBase(url: string): string {
  const base = (import.meta.env.BASE_URL || "/").replace(/\/+$/, "");
  if (!base || !url.startsWith("/") || url.startsWith("//") || url === base || url.startsWith(base + "/")) return url;
  return base + url;
}
