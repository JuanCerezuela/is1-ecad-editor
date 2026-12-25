// iS1 ECAD Editor: whether an EasyEDA file holds a schematic, asked when KiCad's importer found none (B-186).
// Copied to web/standalone/src/lib/is1-easyeda-source.ts by scripts/is1-ecad/rebrand.py.
//
// KiCad's importer answers "no schematic" both for a file without one and for a file whose schematic it can't read
// (SCH_IO_EASYEDA::CanReadSchematicFile swallows every error). The import report then said "No schematic in the project."
// Here the file itself is looked at: a .json, or a .zip with them, also a .zip inside a .zip (EasyEDA's backup).

/** More than this unpacked isn't looked at: a page has other work to do. */
const MAX_BYTES = 300 * 1024 * 1024;
const MAX_DEPTH = 3;
const text = (b: Uint8Array) => new TextDecoder().decode(b);

export interface ZipEntry {
  name: string;
  /** Unpacked size, as the list says. */
  size: number;
  read(): Promise<Uint8Array>;
}
/** The files of a .zip, by its list at the end. Encrypted ones and those packed another way than stored or deflated are left out. Null: no .zip. */
export function zipEntries(b: Uint8Array): ZipEntry[] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  for (const stop = Math.max(0, end - 0xffff); end >= stop && v.getUint32(end, true) !== 0x06054b50; end--);
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) return null;
  const out: ZipEntry[] = [];
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= b.length && v.getUint32(at, true) === 0x02014b50; n--) {
    const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true);
    const nameLength = v.getUint16(at + 28, true), from = v.getUint32(at + 42, true);
    const name = text(b.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (flags & 1 || (method !== 0 && method !== 8) || from + 30 > b.length) continue;
    out.push({
      name,
      size,
      read: async () => {
        const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
        const data = b.subarray(start, start + packed);
        if (method === 0) return data;
        const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      },
    });
  }
  return out;
}

/** EasyEDA's document types: 1 a sheet, 5 a schematic with its sheets. */
function schematicJson(b: Uint8Array): boolean {
  const s = text(b);
  try {
    const j = JSON.parse(s) as { docType?: unknown; head?: { docType?: unknown }; schematics?: unknown } | null;
    const type = String(j?.docType ?? j?.head?.docType ?? "");
    return type === "1" || (type === "5" && Array.isArray(j?.schematics) && j.schematics.length > 0);
  } catch {
    // Damaged: its words still say what it was.
    return /"schematics"\s*:\s*\[\s*\{/.test(s);
  }
}

/** Whether the file holds a schematic, whoever can read it. False as well when it can't be looked into. */
export async function holdsSchematic(name: string, bytes: Uint8Array): Promise<boolean> {
  let left = MAX_BYTES;
  const look = async (n: string, b: Uint8Array, depth: number): Promise<boolean> => {
    if (/\.json$/i.test(n)) return schematicJson(b);
    if (!/\.(zip|epro)$/i.test(n) || depth > MAX_DEPTH) return false;
    for (const e of zipEntries(b) ?? []) {
      // EasyEDA Pro's sheets.
      if (/\.esch$/i.test(e.name) && e.size > 0) return true;
      if (!/\.(json|zip)$/i.test(e.name) || e.size > left) continue;
      left -= e.size;
      const inner = await e.read().catch(() => null);
      if (inner && (await look(e.name, inner, depth + 1))) return true;
    }
    return false;
  };
  try {
    return await look(name, bytes, 1);
  } catch {
    return false;
  }
}

/** The engine's words for a schematic that isn't there (wasm/bindings/is1_import_project_pcb.h reportText). */
const NONE = "  No schematic in the project.";
export const NOT_READ = "Not imported: the file has a schematic, but KiCad can't read it.";
/** The report with what is true. */
export const reportOf = (report: string): string => report.replace(NONE, `  ${NOT_READ}`);
