const gptTiers = "sol|terra|luna|astra";
const gptVersion = "[0-9]+(?:\\.[0-9]+)*";
const gptVersionFirst = new RegExp(`^gpt[\\s_-]+(${gptVersion})[\\s_-]+(${gptTiers})(?=$|[\\s_(-])(.*)$`, "i");
const gptTierFirst = new RegExp(`^gpt[\\s_-]+(${gptTiers})[\\s_-]+(${gptVersion})(?=$|[\\s_(-])(.*)$`, "i");
const gptImage = new RegExp(`^gpt[\\s_-]+image[\\s_-]+(${gptVersion})(?=$|[\\s_(-])(.*)$`, "i");
const claudeRoute = new RegExp(`^claude[\\s_-]+oai[\\s_-]+(${gptVersion})[\\s_-]+(luna|astra)(?=$|[\\s_(-])(.*)$`, "i");
const claudeFamily = /^claude[\s_-]+(opus|sonnet|haiku|fable|mythos)[\s_-]+(\d+(?:(?:[.-]|\s)\d{1,2})?)(?=$|[\s_(-])(.*)$/i;
const acronymCase: Readonly<Record<string, string>> = {
  ai: "AI", api: "API", asr: "ASR", a3b: "A3B", fp8: "FP8", glm: "GLM", gpt: "GPT", hd: "HD",
  it: "IT", jev: "Jev", ocr: "OCR", oss: "OSS", tts: "TTS", vl: "VL"
};
const brandCase: Readonly<Record<string, string>> = {
  deepseek: "DeepSeek", gemini: "Gemini", gemma: "Gemma", llama: "Llama", minimax: "MiniMax",
  mimo: "MiMo", qwen: "Qwen", mistral: "Mistral", claude: "Claude", grok: "Grok", kimi: "Kimi",
  codex: "Codex", flash: "Flash", image: "Image", latest: "Latest", pro: "Pro", preview: "Preview"
};

function upperFirst(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function humanizeSlug(label: string): string {
  const words = label.replace(/[-_]+/g, " ").trim().split(/\s+/);
  return words.map((word) => {
    const lower = word.toLowerCase();
    if (Object.hasOwn(acronymCase, lower)) return acronymCase[lower];
    if (Object.hasOwn(brandCase, lower)) return brandCase[lower];
    const variant = /^(qwen|glm|gemma|llama)(\d[\d.]*)$/i.exec(word);
    if (variant) return (brandCase[variant[1].toLowerCase()] ?? acronymCase[variant[1].toLowerCase()]) + variant[2];
    if (/^\d+(?:\.\d+)?b$/i.test(word)) return word.toUpperCase();
    return upperFirst(word);
  }).join(" ");
}

function formatQualifier(tail: string): string {
  const qualifier = tail.trim().replace(/^[-_]+/, "").trim();
  if (!qualifier) return "";
  // Keep an established route qualifier such as (360) or a catalog's (Alias).
  if (qualifier.startsWith("(")) return ` ${qualifier}`;
  return ` ${humanizeSlug(qualifier)}`;
}

/** Normalize human-visible model labels only; never use this for model IDs. */
export function normalizeProviderModelDisplayLabel(value: string, options: { humanize?: boolean } = {}): string {
  const label = value.trim().replace(/\s+/g, " ");
  const matchLabel = label.replace(/^(?:openai|anthropic)\s*:\s*/i, "");
  const versionFirst = gptVersionFirst.exec(matchLabel);
  if (versionFirst) return `GPT ${upperFirst(versionFirst[2].toLowerCase())} ${versionFirst[1]}${formatQualifier(versionFirst[3])}`;
  const tierFirst = gptTierFirst.exec(matchLabel);
  if (tierFirst) return `GPT ${upperFirst(tierFirst[1].toLowerCase())} ${tierFirst[2]}${formatQualifier(tierFirst[3])}`;
  const image = gptImage.exec(matchLabel);
  if (image) return `GPT Image ${image[1]}${formatQualifier(image[2])}`;
  const routedClaude = claudeRoute.exec(matchLabel);
  if (routedClaude) return `Claude ${upperFirst(routedClaude[2].toLowerCase())} ${routedClaude[1]}${formatQualifier(routedClaude[3])}`;
  const claude = claudeFamily.exec(matchLabel);
  if (claude) return `Claude ${upperFirst(claude[1].toLowerCase())} ${claude[2].replace(/[ -]/, ".")}${formatQualifier(claude[3])}`;
  if (!options.humanize) return label;
  // Recognize a single machine-style slug with an optional existing qualifier.
  // Leave ordinary prose and punctuation in catalog or hand-written labels alone.
  const slug = /^(~?)[\w.]+(?:[-_][\w.]+)*(?: (\(.+\)))?$/u.exec(label);
  if (!slug) return label;
  const isAlias = slug[1] === "~";
  const qualifier = slug[2];
  const base = qualifier ? label.slice(0, -qualifier.length).trimEnd() : label;
  const humanized = humanizeSlug(base.replace(/^~/, ""));
  return `${humanized}${qualifier ? ` ${qualifier}` : isAlias ? " (Alias)" : ""}`;
}
