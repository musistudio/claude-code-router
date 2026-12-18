export function normalizeSseLineEndings(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function createSseLineBuffer() {
  let pending = "";
  let trailingCr = false;

  return {
    append(text: string, onLine: (line: string) => void) {
      if (text.length === 0) {
        return;
      }
      if (trailingCr && text.startsWith("\n")) {
        text = text.slice(1);
      }
      trailingCr = text.endsWith("\r");
      const input = pending + normalizeSseLineEndings(text);
      let start = 0;
      for (let end = input.indexOf("\n"); end !== -1; end = input.indexOf("\n", start)) {
        onLine(input.slice(start, end));
        start = end + 1;
      }
      pending = input.slice(start);
    },
    pending: () => pending,
    endsWithCr: () => trailingCr,
    reset() {
      pending = "";
      trailingCr = false;
    }
  };
}
