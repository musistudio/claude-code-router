import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
// The UMD entry uses an indirect require("./impl/...") that esbuild cannot bundle.
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser/lib/esm/main.js";
import { parse as readToml, stringify as writeToml } from "smol-toml";
import { parseDocument } from "yaml";

export type Dict = Record<string, unknown>;
export function record(value: unknown): Dict {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Unexpected client settings format.");
  return value as Dict;
}
export function list(value: unknown): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error("Expected a list in client settings.");
  return value;
}
export function upsert(value: unknown, additions: unknown[], ours: (row: Dict) => boolean) {
  return [...list(value).filter(row => !ours(record(row))), ...additions];
}
export function subdirectories(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();
}
export function readJson(file: string, fallback: unknown = {}): unknown {
  return decodeJson(read(file), fallback);
}
function decodeJson(raw: Buffer | undefined, fallback: unknown): unknown {
  if (!raw) return fallback;
  const errors: ParseError[] = [];
  const value = parse(raw.toString("utf8").replace(/^\uFEFF/, ""), errors, { allowTrailingComma: true });
  if (errors.length || value == null) throw new Error("Invalid client JSON. The original file was left unchanged.");
  return value;
}
function read(file: string): Buffer | undefined {
  try {
    if (!lstatSync(file).isFile()) throw new Error("Expected a regular client settings file.");
    return readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
export function atomicWrite(file: string, data: Buffer | string) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".miwu-" + randomUUID();
  try {
    writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

type Original = { owned?: Record<string, string>; file: string; before?: string; mode?: number; written: string };
type Staged = { before?: Buffer; after: Buffer; mode?: number };
function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
function sectionHash(value: unknown): string {
  const sorted = (_key: string, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item;
  return hash(Buffer.from(JSON.stringify(value, sorted) ?? "undefined"));
}

function restoreSections(entry: Original, bytes: Buffer) {
  const before = record(decodeJson(entry.before ? Buffer.from(entry.before, "base64") : undefined, {}));
  const current = record(decodeJson(bytes, {}));
  let text = bytes.toString("utf8");
  for (const [key, expected] of Object.entries(entry.owned ?? {})) {
    if (sectionHash(current[key]) !== expected) continue;
    text = applyEdits(text, modify(text, [key], before[key], {}));
  }
  return Buffer.from(text);
}

function restore(entry: Original) {
  if (entry.before === undefined) rmSync(entry.file, { force: true });
  else {
    atomicWrite(entry.file, Buffer.from(entry.before, "base64"));
    if (entry.mode !== undefined) chmodSync(entry.file, entry.mode);
  }
}

// Check existing components even when the final file does not exist. A client
// can store an absolute workspace path or a link inside its private directory.
export class UnsafePrivatePathError extends Error {}

export function checkPrivatePath(root: string, target: string) {
  const rel = path.relative(root, target);
  if (path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep)) throw new UnsafePrivatePathError("Outside the private profile.");
  let current = root;
  for (const part of ["", ...rel.split(path.sep)]) {
    current = path.join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1)) throw new UnsafePrivatePathError("Linked private settings are not supported.");
  }
}

export class ClientFiles {
  private readonly owned = new Map<string, Record<string, string>>();
  private readonly changes = new Map<string, Staged>();
  constructor(readonly journal: string, private readonly root?: string) {
    if (root) checkPrivatePath(root, journal);
  }

  private stage(file: string, edit: (value?: Buffer) => Buffer) {
    if (!path.isAbsolute(file)) throw new Error("Missing absolute client path.");
    if (this.root) checkPrivatePath(this.root, file);
    const previous = this.changes.get(file);
    const before = previous ? previous.before : read(file);
    const mode = before && (lstatSync(file).mode & 0o777);
    this.changes.set(file, { before, mode, after: edit(previous?.after ?? before) });
  }
  bytes(file: string, data: Buffer) {
    this.stage(file, () => data);
  }
  env(file: string, key: string, value: string) {
    this.stage(file, raw => {
      const old = raw?.toString("utf8") ?? "";
      const pattern = new RegExp("^(?:export\\s+)?" + key + "\\s*=.*$", "gm");
      const next = key + "=" + JSON.stringify(value);
      return Buffer.from(pattern.test(old) ? old.replace(pattern, () => next) : old + (old && !old.endsWith("\n") ? "\n" : "") + next + "\n");
    });
  }
  json(file: string, changes: (current: unknown) => [string[], unknown][], initial: unknown = {}) {
    this.stage(file, raw => {
      const current = decodeJson(raw, initial);
      let text = raw?.toString("utf8").replace(/^\uFEFF/, "") ?? JSON.stringify(initial) + "\n";
      for (const [keys, next] of changes(current)) {
        const value = keys.reduce<unknown>((node, key) => record(node)[key], current);
        if (isDeepStrictEqual(value, next)) continue;
        text = applyEdits(text, modify(text, keys, next, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } }));
      }
      const after = Buffer.from(text);
      decodeJson(after, initial);
      return after;
    });
  }
  // Some clients routinely reformat the file and add unrelated settings.
  // Keep hashes of the sections we own so that these edits survive disconnect.
  ownedJson(file: string, fields: Dict) {
    this.fields(file, fields);
    this.owned.set(file, Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, sectionHash(v)])));
  }
  fields(file: string, fields: Dict) {
    this.json(file, () => Object.entries(fields).map(([key, value]) => [[key], value]));
  }
  toml(file: string, update: (current: Dict) => void) {
    this.stage(file, raw => {
      let data: Dict;
      try { data = readToml(raw?.toString("utf8") || ""); }
      catch { throw new Error("Invalid TOML. Existing settings were left unchanged."); }
      update(data);
      return Buffer.from(writeToml(data));
    });
  }
  yaml(file: string, initial: string, edit: (value: unknown) => [(string | number)[], unknown][]) {
    this.stage(file, raw => {
      const doc = parseDocument(raw?.toString("utf8") || initial, { prettyErrors: false });
      if (doc.errors.length) throw new Error("Invalid client YAML. Existing settings were left unchanged.");
      const current = doc.toJS({ maxAliasCount: 50 });
      for (const [keys, value] of edit(current)) doc.setIn(keys, value);
      return Buffer.from(String(doc));
    });
  }
  get paths() { return [...this.changes.keys()]; }

  // Parse and stage every file before changing any. Retain the first
  // original across refreshes. Never restore over edits made by the client.
  commit() {
    const originals = new Map(this.originals().map(item => [item.file, item]));
    const pending: Original[] = [];
    for (const [file, { before, after, mode }] of this.changes) {
      if (before?.equals(after) && (process.platform === "win32" || mode === 0o600)) continue;
      const rollback = { file, before: before?.toString("base64"), mode, written: hash(after) };
      const last = originals.get(file);
      const owned = this.owned.get(file);
      let original: Original = rollback;
      if (last && before) {
        if (last.written === hash(before)) original = { ...last, written: rollback.written };
        else if (owned && last.owned) {
          const base = restoreSections(last, before);
          original = { ...rollback, before: base.toString("base64") };
        }
      }
      originals.set(file, owned ? { ...original, owned } : original);
      pending.push(rollback);
    }
    if (!pending.length) return false;
    const applied: Original[] = [];
    try {
      for (const entry of pending) {
        const { before, after } = this.changes.get(entry.file)!;
        if (!isDeepStrictEqual(read(entry.file), before)) throw new Error("Client settings changed. Retry the connection.");
        if (this.root) checkPrivatePath(this.root, entry.file);
        atomicWrite(entry.file, after);
        applied.push(entry);
      }
      atomicWrite(this.journal, JSON.stringify([...originals.values()]));
      return true;
    } catch (error) {
      for (const entry of applied.reverse()) restore(entry);
      throw error;
    }
  }
  installedPaths() { return this.originals().map(item => item.file); }
  private originals(): Original[] {
    const bytes = read(this.journal);
    return bytes ? JSON.parse(bytes.toString("utf8")) : [];
  }
  disconnect() {
    for (const original of this.originals()) {
      const bytes = read(original.file);
      if (bytes && hash(bytes) === original.written) restore(original);
      else if (bytes && original.owned) {
        const restored = restoreSections(original, bytes);
        if (!restored.equals(bytes)) atomicWrite(original.file, restored);
      }
    }
    rmSync(this.journal, { force: true });
  }
}
