import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";

const maxBody = 4 * 1024 * 1024;
const pinPattern = /^mw2\.(share-[a-f0-9]{32})\.([a-f0-9]{64})\.(0|[1-9]\d*)$/;
const digest = (data: Buffer) => createHash("sha256").update(data).digest();
const raw = (key: KeyObject) => Buffer.from(key.export({ format: "jwk" }).x!, "base64url");

// This pin comes from the publishing device via a trusted channel. Neither
// the relay nor a model listing can supply an encryption key or a default cap.
export function parsePublisher(shareId: string, pin: string) {
  const match = typeof pin === "string" && pinPattern.exec(pin);
  if (!match || match[1] !== shareId || !Number.isSafeInteger(Number(match[3])))
    throw new Error("Verify the publisher pin for this lease outside Cloud.");
  return { publicKey: Buffer.from(match[2], "hex"), cap: Number(match[3]) || undefined };
}

export function publisherKeys(shareId: string, cap?: number) {
  const { privateKey, publicKey } = generateKeyPairSync("x25519");
  const pin = ["mw2", shareId, raw(publicKey).toString("hex"), cap ?? 0].join(".");
  parsePublisher(shareId, pin);
  return { pin, privateKey };
}

export function statement(shareId: string, fields: string, wire: Buffer) {
  return Buffer.from(["restai-chat-v2", shareId, fields, digest(wire).toString("hex")].join("\n"));
}

// Fresh sender key for every request. Include the recipient, lease, policy,
// signer, alias, timestamp, nonce and exact routing header in the KDF context.
function derive(privateKey: KeyObject, peer: Buffer, pin: string, fields: string, header: Buffer) {
  const publicKey = createPublicKey({
    format: "jwk",
    key: { kty: "OKP", crv: "X25519", x: peer.toString("base64url") },
  });
  const secret = diffieHellman({ privateKey, publicKey });
  if (secret.equals(Buffer.alloc(32))) throw new Error("Invalid peer key");
  const salt = createHash("sha256")
    .update(pin + "\n" + fields + "\n")
    .update(header)
    .digest();
  const key = Buffer.from(hkdfSync("sha256", secret, salt, "restai-chat-v2/request", 32));
  const response = (wire: Buffer) =>
    Buffer.from(
      hkdfSync(
        "sha256",
        secret,
        salt,
        Buffer.concat([Buffer.from("restai-chat-v2/response"), digest(wire)]),
        32,
      ),
    );
  return { key, response };
}

// Clear authenticated routing header: u16be model length, UTF-8 model,
// u64be requested output limit (0 = omitted), 32-byte ephemeral public key.
export function sealChat(
  identity: { publicKey: string; privateKey: KeyObject },
  shareId: string,
  prefix: string,
  pin: string,
  body: Buffer,
) {
  const recipient = parsePublisher(shareId, pin);
  if (body.length > maxBody || !/^[a-zA-Z0-9_-]{1,96}$/.test(prefix))
    throw new Error("Invalid chat destination or size.");
  const input = JSON.parse(body.toString());
  if (typeof input.model !== "string") throw new Error("Invalid model.");
  const model = Buffer.from(input.model, "utf8");
  const limit = input.max_tokens ?? input.max_completion_tokens ?? 0;
  if (model.length > 256 || !Number.isSafeInteger(limit) || limit < 0)
    throw new Error("Invalid model or output limit.");
  const fields = [
    "v2",
    identity.publicKey,
    prefix,
    Date.now(),
    randomBytes(16).toString("hex"),
  ].join(".");
  const ephemeral = generateKeyPairSync("x25519");
  const header = Buffer.alloc(42 + model.length);
  header.writeUInt16BE(model.length);
  model.copy(header, 2);
  header.writeBigUInt64BE(BigInt(limit), model.length + 2);
  raw(ephemeral.publicKey).copy(header, model.length + 10);
  const keys = derive(ephemeral.privateKey, recipient.publicKey, pin, fields, header);
  const cipher = createCipheriv("aes-256-gcm", keys.key, Buffer.alloc(12));
  cipher.setAAD(header);
  const wire = Buffer.concat([header, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
  const proof =
    fields +
    "." +
    sign(null, statement(shareId, fields, wire), identity.privateKey).toString("hex");
  return { proof, wire, responseKey: keys.response(wire) };
}

function decrypt(key: Buffer, iv: Buffer, aad: Buffer, payload: Buffer) {
  const cipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  cipher.setAuthTag(payload.subarray(-16));
  // Never release update() output before final() authenticates the record.
  return Buffer.concat([cipher.update(payload.subarray(0, -16)), cipher.final()]);
}

// Called only after checking the Ed25519 signature on the original envelope.
export function openChat(
  recipient: ReturnType<typeof publisherKeys>,
  fields: string,
  wire: Buffer,
) {
  const n = wire.readUInt16BE();
  if (!n || n > 256 || wire.length <= n + 58 || wire.length > maxBody + n + 58)
    throw new Error("Invalid sealed request.");
  const header = wire.subarray(0, n + 42);
  const keys = derive(recipient.privateKey, header.subarray(-32), recipient.pin, fields, header);
  const body = decrypt(keys.key, Buffer.alloc(12), header, wire.subarray(header.length));
  const input = JSON.parse(body.toString());
  if (
    typeof input.model !== "string" ||
    !header.subarray(2, n + 2).equals(Buffer.from(input.model, "utf8")) ||
    header.readBigUInt64BE(n + 2) !== BigInt(input.max_tokens ?? input.max_completion_tokens ?? 0)
  )
    throw new Error("Routing mismatch.");
  return { body, responseKey: keys.response(wire) };
}

// RestAI's sealed_chat.rs emits independent records. The nonce counter is
// implicit, so dropped, duplicated and reordered records fail authentication.
export async function* openRecords(source: AsyncIterable<Buffer>, key: Buffer) {
  const iterator = source[Symbol.asyncIterator]();
  let chunk: Buffer = Buffer.alloc(0);
  async function read(size: number) {
    const out = Buffer.allocUnsafe(size);
    for (let offset = 0; offset < size; ) {
      if (!chunk.length) {
        const next = await iterator.next();
        if (next.done) throw new Error("Truncated sealed response.");
        chunk = next.value;
      }
      const n = chunk.copy(out, offset);
      chunk = chunk.subarray(n);
      offset += n;
    }
    return out;
  }
  try {
    for (let index = 0; index < 0xffffffff; index++) {
      const head = await read(4);
      const len = head.readUInt32BE();
      if (len > 65536) throw new Error("Oversize sealed response frame.");
      const iv = Buffer.alloc(12);
      iv.writeUInt32BE(index, 8);
      const aad = len ? head : Buffer.concat([head, await read(16)]);
      const plain = decrypt(key, iv, aad, await read(len + 16));
      if (!len) {
        if (chunk.length || !(await iterator.next()).done)
          throw new Error("Trailing sealed response data.");
        return;
      }
      yield plain;
    }
    throw new Error("Too many sealed response frames.");
  } finally {
    await iterator.return?.();
  }
}

// Non-streaming consumers get one authenticated body. In SSE mode emit
// complete lines immediately except the terminal marker. A transport close,
// even exactly between records, must never look like a successful completion.
export async function* openResponse(source: AsyncIterable<Buffer>, key: Buffer, stream: boolean) {
  const parts: Buffer[] = [];
  let size = 0;
  let done = false;
  const append = (b: Buffer) => {
    if ((size += b.length) > 16 * 1024 * 1024) throw new Error("Oversize response.");
    parts.push(b);
  };
  for await (const frame of openRecords(source, key)) {
    if (!stream) {
      append(frame);
      continue;
    }
    let offset = 0;
    while (offset < frame.length) {
      const end = frame.indexOf(10, offset);
      if (end === -1) {
        append(frame.subarray(offset));
        break;
      }
      append(frame.subarray(offset, end + 1));
      offset = end + 1;
      const line = Buffer.concat(parts, size);
      parts.length = size = 0;
      const text = line.toString().trim();
      if (done) {
        if (text) throw new Error("Trailing SSE data.");
      } else if (/^data:\s*\[DONE\]$/.test(text)) {
        done = true;
      } else {
        if (line.subarray(0, -2).includes(13)) throw new Error("Invalid SSE line.");
        yield line;
      }
    }
  }
  if (stream) {
    if (!done || size) throw new Error("Incomplete SSE response.");
    yield Buffer.from("data: [DONE]\n\n");
  } else {
    const body = Buffer.concat(parts, size);
    if (!Array.isArray(JSON.parse(body.toString())?.choices))
      throw new Error("Invalid chat response.");
    yield body;
  }
}
