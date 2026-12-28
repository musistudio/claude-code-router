import { mediaService, validInlineImage } from "@miwu/core/media/service";
import { GatewayHookError } from "../core-runtime/restai-lifecycle";
import { isRecord, stringValue } from "../internal/value";
import type { ServerToolTranscript } from "./server-tool-results";

type Json = Record<string, unknown>;

function imageData(item: Json) {
  if (typeof item.result !== "string") return;
  const type = item.output_format ?? (item.result.startsWith("/9j/") ? "jpeg" : item.result.startsWith("UklGR") ? "webp" : "png");
  return "data:image/" + type + ";base64," + item.result;
}

// Only user-provided bytes and prior generated output can become edit inputs.
// Never interpret paths, URLs or image data fabricated by the language model.
export function projectImageInput(body: Json, collect: boolean) {
  let supplied: string[] = [];
  let previous: string | undefined;
  if (!Array.isArray(body.input)) return supplied;
  body.input = body.input.map(item => {
    if (!isRecord(item)) return item;
    if (item.type === "image_generation_call") {
      const generated = imageData(item);
      if (generated) {
        previous = generated;
        supplied = [];
      }
      return { role: "assistant", content: "Prior image generation: " + (stringValue(item.revised_prompt) ?? item.status ?? "completed") };
    }
    if (!collect || item.role !== "user" || !Array.isArray(item.content)) return item;
    if (item.content.some(block => isRecord(block) && block.type === "input_image")) supplied = [];
    return { ...item, content: item.content.map(block => {
      if (!isRecord(block) || block.type !== "input_image") return block;
      if (typeof block.image_url !== "string" || !validInlineImage(block.image_url))
        throw new GatewayHookError("ToolHub edits require inline PNG, JPEG or WebP input.", 400);
      supplied.push(block.image_url);
      return { type: "input_text", text: "[Input image " + supplied.length + " available to the image editing tool]" };
    }) };
  });
  if (supplied.length > 3) throw new GatewayHookError("ToolHub supports up to three edit images.", 400);
  return supplied.length || !previous || !collect ? supplied : [previous];
}

export function hostedImageTool(declaration: Json, selector: string, images: string[], transcript: ServerToolTranscript) {
  const action = declaration.action ?? "auto";
  if (!["auto", "edit", "generate"].includes(String(action)) || declaration.input_image_mask != null ||
      declaration.background === "transparent" || declaration.partial_images || declaration.moderation === "low" ||
      (declaration.output_format != null && declaration.output_format !== "png") || declaration.output_compression != null ||
      (declaration.quality != null && declaration.quality !== "auto") || declaration.input_fidelity != null)
    throw new GatewayHookError("Unsupported ToolHub image generation options.", 400);
  if (action === "edit" && !images.length) throw new GatewayHookError("Image editing requires a reference image.", 400);
  const size = declaration.size ?? "auto";
  const ratio = new Map([["1024x1024", "1:1"], ["1536x1024", "3:2"], ["1024x1536", "2:3"]]);
  if (size !== "auto" && !ratio.has(String(size))) throw new GatewayHookError("Unsupported image size.", 400);
  const canEdit = !!images.length && action !== "generate";
  const parameters = { type: "object", additionalProperties: false, required: ["prompt"], properties: {
    prompt: { type: "string", maxLength: 20000 },
    ...(canEdit && action === "auto" && { action: { type: "string", enum: ["edit", "generate"] } })
  } };
  return {
    description: canEdit ? "Edit the supplied image(s) using the prompt. Do not request file paths." :
      "Generate an image from a complete prompt. The client receives the generated image directly.",
    parameters,
    async run(args: Json, signal: AbortSignal) {
      const prompt = stringValue(args.prompt);
      const edit = canEdit && (action === "edit" || args.action !== "generate");
      if (!prompt || prompt.length > 20000 || Object.keys(args).some(k => !Object.hasOwn(parameters.properties, k)) ||
          (args.action != null && args.action !== "generate" && args.action !== "edit")) {
        transcript.addImage("", undefined, edit);
        return JSON.stringify({ error: "invalid_image_arguments" });
      }
      try {
        const result = await mediaService.hostedImage(prompt, edit ? images : [], selector, ratio.get(String(size)), signal);
        transcript.addImage(prompt, result.data, edit, result.mime.split("/")[1]);
        return JSON.stringify({ delivered_to_client: true, operation: edit ? "edit" : "generate" });
      } catch {
        signal.throwIfAborted();
        transcript.addImage(prompt, undefined, edit);
        return JSON.stringify({ error: "image_generation_failed" });
      }
    }
  };
}
