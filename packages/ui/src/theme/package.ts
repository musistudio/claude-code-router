import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { MAX_THEME_BYTES, type Theme } from "@miwu/core/theme/contracts";
import { validateTheme } from "@miwu/core/theme/resolver";

export function readAsset(bytes: Uint8Array, type: "font" | "icon") {
  if (type === "icon") {
    if (bytes.length < 24 || bytes.length > 130000) throw Error("PNG · 128 KB");
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (header.getUint32(16) > 512 || header.getUint32(20) > 512) throw Error("PNG · 512 × 512");
  }
  let data = "";
  for (let i = 0; i < bytes.length; i += 0x4000) data += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return "data:" + (type === "icon" ? "image/png" : "font/woff2") + ";base64," + btoa(data);
}
const decode = (data: string) => Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0));

export function exportTheme(theme: Theme) {
  const { icons, font, ...style } = validateTheme(theme);
  const files: Record<string, Uint8Array> = {
    "manifest.json": strToU8(
      JSON.stringify({ format: 1, name: style.name, version: style.version ?? "1.0.0", theme: "theme.json" }, null, 2)
    ),
    "theme.json": strToU8(JSON.stringify(style, null, 2))
  };
  for (const [key, data] of Object.entries(icons ?? {})) files["icons/" + key + ".png"] = decode(data);
  if (font) files["fonts/theme.woff2"] = decode(font);
  return zipSync(files);
}
export function importTheme(data: Uint8Array): Theme {
  if (data.length > MAX_THEME_BYTES) throw Error("Theme · 2 MB");
  if (data[0] !== 80 || data[1] !== 75) return validateTheme(JSON.parse(strFromU8(data)));
  const names = new Set<string>();
  let size = 0;
  const files = unzipSync(data, {
    filter(file) {
      if (
        !/^(?:manifest\.json|theme\.json|icons\/[a-z.-]+\.png|fonts\/theme\.woff2)$/.test(file.name) ||
        names.has(file.name) ||
        names.size >= 16 ||
        (size += file.originalSize) > MAX_THEME_BYTES
      )
        throw Error("Invalid theme archive");
      names.add(file.name);
      return true;
    }
  });
  if (!files["manifest.json"] || !files["theme.json"]) throw Error("Missing manifest.json or theme.json");
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  if (manifest.format !== 1 || manifest.theme !== "theme.json") throw Error("Unknown .miwu-theme format");
  const theme = validateTheme(JSON.parse(strFromU8(files["theme.json"])));
  for (const [name, bytes] of Object.entries(files)) {
    if (name.startsWith("icons/")) (theme.icons ??= {})[name.slice(6, -4)] = readAsset(bytes, "icon");
    if (name === "fonts/theme.woff2") theme.font = readAsset(bytes, "font");
  }
  return validateTheme(theme);
}
export function download(filename: string, data: string | Uint8Array) {
  const blob = new Blob([typeof data === "string" ? data : new Uint8Array(data)], {
    type: typeof data === "string" ? "application/json" : "application/zip"
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename.replace(/[/\\:*?"<>|]/g, "-");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
