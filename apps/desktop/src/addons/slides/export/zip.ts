const TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = TABLE[(value ^ byte) & 255]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

async function deflate(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Response(bytes).body!.pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A zip archive with the files in the order they are given. Pictures are packed already and go in as they are. */
export async function zip(files: { path: string; data: string | Uint8Array<ArrayBuffer> }[]): Promise<Uint8Array<ArrayBuffer>> {
  const bodies: Uint8Array<ArrayBuffer>[] = [];
  const list: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  let listed = 0;
  for (const { path, data } of files) {
    const name = new TextEncoder().encode(path);
    const text = typeof data === "string";
    const plain = text ? new TextEncoder().encode(data) : data;
    const small = text && typeof CompressionStream !== "undefined";
    const packed = small ? await deflate(plain) : plain;
    // Version, flag for UTF-8 names, method, 1 January 2026, check, sizes, length of the name.
    const shared = new DataView(new ArrayBuffer(26));
    [20, 0x800, small ? 8 : 0, 0, 0x5c21].forEach((value, index) => shared.setUint16(index * 2, value, true));
    [crc(plain), packed.length, plain.length].forEach((value, index) => shared.setUint32(10 + index * 4, value, true));
    shared.setUint16(22, name.length, true);
    bodies.push(Uint8Array.of(0x50, 0x4b, 3, 4), new Uint8Array(shared.buffer), name, packed);
    const rest = new DataView(new ArrayBuffer(14));
    rest.setUint32(10, at, true);
    list.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), new Uint8Array(shared.buffer), new Uint8Array(rest.buffer), name);
    at += 30 + name.length + packed.length;
    listed += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, listed, true);
  end.setUint32(16, at, true);
  const whole = new Uint8Array(at + listed + 22);
  let filled = 0;
  for (const part of [...bodies, ...list, new Uint8Array(end.buffer)]) {
    whole.set(part, filled);
    filled += part.length;
  }
  return whole;
}
