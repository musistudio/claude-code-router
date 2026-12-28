// The CDN button is distributed as one standalone script with no runtime imports.
import { readFileSync, writeFileSync } from "node:fs";
import { motionVariables } from "../packages/ui/src/motion/tokens.ts";

const file = new URL("./public/miwu-provider-buttons.js", import.meta.url);
const source = readFileSync(file, "utf8");
const names = new Set([...source.matchAll(/var\(--miwupb-(duration-[\w-]+|ease-[\w-]+)\)/g)].map(match => match[1]));
const tokens = motionVariables();
const css = [...names].map(name => {
  const value = tokens[`--ui-${name}`];
  if (!value) throw new Error(`Unknown motion token: ${name}`);
  return `--miwupb-${name}:${value}`;
}).join(";");
const marker = /\/\* motion:start \*\/.*?\/\* motion:end \*\//;
if (!marker.test(source) || !names.size) throw new Error("Missing CDN motion tokens");
const next = source.replace(marker, `/* motion:start */ ".miwu-provider-button{${css}}" /* motion:end */`);
if (next !== source) {
  if (process.argv.includes("--check")) throw new Error("Run npm run sync:motion in cdn/");
  writeFileSync(file, next);
}
