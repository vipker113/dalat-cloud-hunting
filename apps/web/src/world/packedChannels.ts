/**
 * Compact container for baked world data: each channel is delta-coded and split into byte planes so gzip can
 * shrink it, then restored to a typed array in one linear pass.
 */
export type ChannelArray = Uint8Array | Uint16Array | Uint32Array;

export interface Channel {
  data: ChannelArray;
  /** Row length for 2D data (predicts from left + up); omit for 1D data (predicts from the previous value) */
  width?: number;
}

interface ChannelHeader {
  name: string;
  bytes: 1 | 2 | 4;
  length: number;
  width: number;
}

function predict(data: ChannelArray, i: number, width: number): number {
  if (width === 0) return i > 0 ? data[i - 1] : 0;
  const left = i % width > 0;
  if (i < width) return left ? data[i - 1] : 0;
  return left ? data[i - 1] + data[i - width] - data[i - width - 1] : data[i - width];
}

export function packChannels(channels: Record<string, Channel>): Uint8Array {
  const headers: ChannelHeader[] = [];
  let bodyBytes = 0;
  for (const [name, { data, width = 0 }] of Object.entries(channels)) {
    const bytes = data.BYTES_PER_ELEMENT as 1 | 2 | 4;
    headers.push({ name, bytes, length: data.length, width });
    bodyBytes += data.byteLength;
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify(headers));
  const out = new Uint8Array(4 + headerBytes.length + bodyBytes);
  new DataView(out.buffer).setUint32(0, headerBytes.length, true);
  out.set(headerBytes, 4);

  let offset = 4 + headerBytes.length;
  for (const { name, bytes, length, width } of headers) {
    const { data } = channels[name];
    for (let i = 0; i < length; i++) {
      const delta = (data[i] - predict(data, i, width)) | 0;
      const zigzag = bytes === 4 ? (delta << 1) ^ (delta >> 31) : delta;
      for (let b = 0; b < bytes; b++) out[offset + b * length + i] = zigzag >>> (b * 8);
    }
    offset += length * bytes;
  }
  return out;
}

export function unpackChannels(packed: Uint8Array): Record<string, ChannelArray> {
  const headerLength = new DataView(packed.buffer, packed.byteOffset).getUint32(0, true);
  const headers = JSON.parse(
    new TextDecoder().decode(packed.subarray(4, 4 + headerLength))
  ) as ChannelHeader[];

  const out: Record<string, ChannelArray> = {};
  let offset = 4 + headerLength;
  for (const { name, bytes, length, width } of headers) {
    const data =
      bytes === 1
        ? new Uint8Array(length)
        : bytes === 2
          ? new Uint16Array(length)
          : new Uint32Array(length);
    for (let i = 0; i < length; i++) {
      let delta = packed[offset + i];
      if (bytes > 1) delta |= packed[offset + length + i] << 8;
      if (bytes === 4) {
        delta |= (packed[offset + length * 2 + i] << 16) | (packed[offset + length * 3 + i] << 24);
        delta = (delta >>> 1) ^ -(delta & 1);
      }
      data[i] = predict(data, i, width) + delta;
    }
    out[name] = data;
    offset += length * bytes;
  }
  return out;
}
