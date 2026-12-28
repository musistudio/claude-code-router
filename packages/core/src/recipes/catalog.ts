import { fetchPublicManifest } from "@miwu/core/providers/manifest-service";
import { parseRecipe, type Recipe } from "./engine";
import bundled from "./registry.json";

export const catalog = bundled;
export function readCatalog(extra: unknown = []): Recipe[] {
  const local = bundled.map(parseRecipe);
  if (!Array.isArray(extra) || extra.length > 128) throw new Error("Invalid recipe registry.");
  const ids = new Set(local.map(r => r.id));
  for (const entry of extra) {
    const item = parseRecipe(entry);
    if (ids.has(item.id)) throw new Error("Duplicate registry ID: " + item.id);
    ids.add(item.id);
    local.push(item);
  }
  return local;
}

export async function listRecipes() {
  const url = process.env.MIWU_RECIPE_CATALOG_URL?.trim();
  if (url) {
    try {
      return readCatalog(await fetchPublicManifest(url));
    } catch {
      console.warn("[recipes] Configured registry unavailable or invalid. Using the bundled catalog.");
    }
  }
  return readCatalog();
}
