import { closeSync, openSync, readSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

const quote = '"'.charCodeAt(0);
const backslash = "\\".charCodeAt(0);
const openArray = "[".charCodeAt(0);
const closeArray = "]".charCodeAt(0);
const openObject = "{".charCodeAt(0);
const closeObject = "}".charCodeAt(0);

// Locate record boundaries only. JSON.parse still validates the envelope and
// each record, including escaped strings and arbitrary nested source metadata.
// Callers must discard all emitted rows if validation fails at the end.
export function readCatalogModels(file: string, emit: (model: unknown) => void): void {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let header: { schemaVersion?: unknown } | undefined;
  let inModels = false;
  let count = 0;
  let pending = "";

  function consume(chunk: string) {
    let start = 0;
    function take(end: number): string {
      const value = pending + chunk.slice(start, end);
      pending = "";
      start = end;
      return value;
    }
    for (let i = 0; i < chunk.length; i++) {
      const char = chunk.charCodeAt(i);
      // Outside a string, only the quote delimiter is structural below "[".
      if (!quoted && char < openArray && char !== quote) continue;
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === backslash) escaped = true;
        else if (char === quote) quoted = false;
        continue;
      }
      if (char === quote) {
        quoted = true;
        continue;
      }
      if (char === openArray && depth === 1 && !header) {
        // Test the top-level property name with JSON.parse so keys containing
        // escapes work too. Other arrays (e.g. sources) stay in the envelope.
        const before = pending + chunk.slice(start, i);
        const properties = JSON.parse(before + "null}");
        if (Object.keys(properties).at(-1) === "models" && properties.models === null) {
          header = properties;
          inModels = true;
          pending = "";
          start = i + 1;
        }
      } else if (inModels && depth === 2 && char === openObject) {
        const separator = take(i);
        if (!(count ? /^[\t\n\r ]*,[\t\n\r ]*$/ : /^[\t\n\r ]*$/).test(separator)) {
          throw new Error("Invalid model catalog separator");
        }
      } else if (inModels && depth === 3 && char === closeObject) {
        const item = JSON.parse(take(i + 1));
        if (typeof item?.id !== "string") throw new Error("Invalid model catalog record");
        emit(item);
        count++;
      } else if (inModels && depth === 2 && char === closeArray) {
        if (!/^[\t\n\r ]*$/.test(take(i))) throw new Error("Invalid model catalog array");
        inModels = false;
        start = i + 1;
      }
      if (char === openArray || char === openObject) depth++;
      if (char === closeArray || char === closeObject) depth--;
    }
    pending += chunk.slice(start);
  }

  const bytes = Buffer.allocUnsafe(64 * 1024);
  const decoder = new StringDecoder("utf8");
  const fd = openSync(file, "r");
  try {
    let first = true;
    for (;;) {
      const length = readSync(fd, bytes, 0, bytes.length, null);
      if (!length) break;
      const chunk = decoder.write(bytes.subarray(0, length));
      consume(first ? chunk.replace(/^\uFEFF/, "") : chunk);
      first = false;
    }
    consume(decoder.end());
  } finally {
    closeSync(fd);
  }
  if (!count || !header || inModels || depth !== 0) throw new Error("Invalid model catalog");
  // Validate the remainder as an object after a placeholder property. A later
  // "models" key would replace the array whose records we already emitted.
  const tail = JSON.parse('{"":null' + pending);
  const version = Object.hasOwn(tail, "schemaVersion") ? tail.schemaVersion : header.schemaVersion;
  if (version !== 2 || Object.hasOwn(tail, "models")) throw new Error("Invalid model catalog");
}
