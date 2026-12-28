import type { IncomingMessage } from "node:http";
import { isRecord } from "@miwu/core/gateway/internal/value";

const mediaLimit = 256 * 1024 * 1024;
const maxField = 256 * 1024;
const controls = new Set(["model", "prompt", "seconds", "size"]);
export class UploadError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

// Only text fields enter normal routing, request logs and provider hooks.
// File objects remain private to the request, including across a retry.
export class RestaiUpload {
  private constructor(private readonly form: FormData, readonly fields: Record<string, string | string[]>, readonly imageCount: number) {}

  static async read(request: IncomingMessage, path: string) {
    const type = request.headers["content-type"] ?? "";
    if (!/^multipart\/form-data\b/i.test(type)) return;
    if (request.method !== "POST" || !/^\/(?:v1\/)?(?:images\/(?:edits|generations)|videos(?:\/generations)?)\/?$/.test(path)) {
      throw new UploadError("Multipart is only supported for image and video requests", 415);
    }
    const limit = () => new UploadError("Media request exceeds 256 MiB", 413);
    if (Number(request.headers["content-length"]) > mediaLimit) throw limit();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > mediaLimit) throw limit();
      chunks.push(chunk);
    }
    let form: FormData;
    try {
      form = await new Response(Buffer.concat(chunks), { headers: { "content-type": type } }).formData();
    } catch {
      throw new UploadError("Invalid multipart form or boundary");
    }
    const fields: Record<string, string | string[]> = Object.create(null);
    let count = 0;
    let imageCount = 0;
    for (const [name, value] of form) {
      if (!name || ++count > 1024 || /[\r\n\0]/.test(name)) throw new UploadError("Invalid multipart fields");
      const canonical = name.trim().toLowerCase();
      if (controls.has(canonical) && (name !== canonical || typeof value !== "string" || name in fields)) {
        throw new UploadError("Invalid or duplicate multipart field " + canonical);
      }
      if (typeof value !== "string") {
        if (value.type.startsWith("image/") || /^(?:images?|mask|input_reference)(?:\[\d*\])?$/.test(canonical)) imageCount++;
        continue;
      }
      if (Buffer.byteLength(value) > maxField) throw new UploadError("Multipart text field too large", 413);
      fields[name] = name in fields ? [fields[name], value].flat() : value;
    }
    if (typeof fields.model !== "string" || !fields.model.trim()) throw new UploadError("Missing multipart model");
    return new RestaiUpload(form, fields, imageCount);
  }

  encode(fields: unknown) {
    if (!isRecord(fields)) throw new UploadError("Invalid multipart metadata");
    const form = new FormData();
    for (const [key, value] of this.form) {
      if (typeof value !== "string") form.append(key, value);
    }
    for (const [key, value] of Object.entries(fields)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item != null) form.append(key, typeof item === "string" ? item : JSON.stringify(item));
      }
    }
    return form;
  }
}
