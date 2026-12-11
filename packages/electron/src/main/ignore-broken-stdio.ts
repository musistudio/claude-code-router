type StdioStream = Pick<NodeJS.WriteStream, "on">;

/**
 * Keeps console output from crashing the process once the parent console or
 * pipe that stdout/stderr were attached to is gone. Node's console only
 * swallows its own write errors while the stream has no 'error' listener, so
 * a persistent listener that ignores every error is needed here.
 */
export function ignoreBrokenStdio(streams: StdioStream[] = [process.stdout, process.stderr]): void {
  // stdout/stderr are diagnostics only; once the attached console/pipe is gone, no write error may crash the app (#2013).
  for (const stream of streams) stream.on("error", () => {});
}
