export function windowsBatchSetLine(key: string, value: string, indent = ""): string {
  return `${indent}set ${key}=${windowsBatchEscapeValue(value)}`;
}

export function windowsBatchEscapeValue(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\^/g, "^^")
    .replace(/%/g, "%%")
    .replace(/"/g, '^"')
    .replace(/[&|<>()]/g, "^$&");
}

/**
 * Arguments that make cmd.exe run a .cmd or .bat file and hand it `args` unchanged. Spawn them with
 * `windowsVerbatimArguments`. Keep in sync with the copy in the CLI middleware runtime script.
 */
export function windowsBatchSpawnArgs(command: string, args: string[]): string[] {
  return ["/d", "/e:on", "/v:off", "/s", "/c", `"${[command, ...args].map(windowsBatchQuoteArgument).join(" ")}"`];
}

// Doubling a quote, unlike a caret or \", keeps cmd inside the quoted string. The value then also
// survives a batch file that forwards %* to another one, as CCR wrappers do for npm shims.
function windowsBatchQuoteArgument(value: string): string {
  const quoted = value
    // cmd ends the command at a line break.
    .replace(/\r?\n/g, " ")
    .replace(/(\\*)"/g, '$1$1""')
    .replace(/(\\+)$/, "$1$1")
    // %cd:~,% expands to nothing and stops cmd from reading the text as a variable.
    .replace(/%/g, "%%cd:~,%");
  return `"${quoted}"`;
}
