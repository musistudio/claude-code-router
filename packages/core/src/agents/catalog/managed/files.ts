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

type Original = { file: string; before?: string; mode?: number; written: string };
type Staged = { before?: Buffer; after: Buffer; mode?: number };
function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
function restore(entry: Original) {
  if (entry.before === undefined) rmSync(entry.file, { force: true });
  else {
    atomicWrite(entry.file, Buffer.from(entry.before, "base64"));
    if (entry.mode !== undefined) chmodSync(entry.file, entry.mode);
  }
}

export class ClientFiles {
  private readonly changes = new Map<string, Staged>();
  constructor(readonly journal: string) {}

  private stage(file: string, edit: (value?: Buffer) => Buffer) {
    if (!path.isAbsolute(file)) throw new Error("Missing absolute client path.");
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
      originals.set(file, last && before && last.written === hash(before) ? { ...last, written: rollback.written } : rollback);
      pending.push(rollback);
    }
    if (!pending.length) return false;
    const applied: Original[] = [];
    try {
      for (const entry of pending) {
        const { before, after } = this.changes.get(entry.file)!;
        if (!isDeepStrictEqual(read(entry.file), before)) throw new Error("Client settings changed. Retry the connection.");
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
    }
    rmSync(this.journal, { force: true });
  }
}
