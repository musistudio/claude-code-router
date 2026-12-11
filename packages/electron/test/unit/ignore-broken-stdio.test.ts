import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { ignoreBrokenStdio } from "@ccr/electron/main/ignore-broken-stdio.ts";

function stdioError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: write failed`), { code });
}

test("ignoreBrokenStdio swallows broken-pipe errors on every stream", () => {
  const streams = [new EventEmitter(), new EventEmitter()];
  ignoreBrokenStdio(streams as any);

  for (const stream of streams) {
    assert.doesNotThrow(() => stream.emit("error", stdioError("EPIPE")));
    assert.doesNotThrow(() => stream.emit("error", stdioError("ERR_STREAM_DESTROYED")));
  }
});

test("ignoreBrokenStdio also swallows other stream errors", () => {
  const stream = new EventEmitter();
  ignoreBrokenStdio([stream as any]);

  assert.doesNotThrow(() => stream.emit("error", stdioError("EIO")));
  assert.doesNotThrow(() => stream.emit("error", new Error("no code")));
});
