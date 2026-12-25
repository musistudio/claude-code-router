// Sample the already loaded avatar, including custom provider icons. Ignore the
// white/transparent canvas and prefer saturated pixels over dark outlines.
export function accountIconColor(pixels: Uint8ClampedArray): string {
  const buckets = new Map<number, { weight: number; hue: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4);
    const max = Math.max(r, g, b);
    const delta = max - Math.min(r, g, b);
    if (a < 128 || delta < 35) continue;
    const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    const hue = Math.round(360 + sector * 60) % 360;
    const key = Math.floor(hue / 15);
    const bucket = buckets.get(key) ?? { weight: 0, hue: 0 };
    bucket.weight += delta;
    bucket.hue += hue * delta;
    buckets.set(key, bucket);
  }
  const dominant = [...buckets.values()].sort((a, b) => b.weight - a.weight)[0];
  if (!dominant) return "light-dark(#25272b, #e4e6eb)";
  const hue = Math.round(dominant.hue / dominant.weight);
  // Darken yellows and greens on light surfaces.
  const lightness = hue >= 40 && hue < 180 ? 36 : 54;
  return `light-dark(hsl(${hue} 72% ${lightness}%), hsl(${hue} 82% 72%))`;
}

const colors = new Map<string, string>();

export function readAccountIconColor(image: HTMLImageElement): string | undefined {
  const cached = colors.get(image.src);
  if (cached) return cached;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 24;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(image, 0, 0, 24, 24);
    const color = accountIconColor(context.getImageData(0, 0, 24, 24).data);
    if (colors.size >= 64) colors.clear();
    colors.set(image.src, color);
    return color;
  } catch {
    // Remote images may be visible but disallow canvas reads.
    return undefined;
  }
}

export function fallbackAccountColor(provider: string): string {
  let hash = 0;
  for (const char of provider.trim().toLowerCase()) hash = (31 * hash + char.charCodeAt(0)) >>> 0;
  return ["blue", "violet", "teal", "amber", "rose", "slate"].map(name => `var(--tray-${name})`)[hash % 6];
}
