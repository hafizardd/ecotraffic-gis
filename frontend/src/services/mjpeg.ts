// Length-delimited JPEG parts; allocate each frame once and decode only complete frames.
import { getApiBase } from "./api";

const decoder = new TextDecoder();
const MAX_HEADER_BYTES = 8192;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export async function openMjpegStream(
  cameraId: string,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const apiBase = getApiBase();
  if (!apiBase) {
    throw new Error("API unavailable");
  }
  const response = await fetch(
    `${apiBase}/api/cameras/${encodeURIComponent(cameraId)}/tracked.mjpg`,
    { signal, cache: "no-store" },
  );
  if (!response.ok || !response.body) {
    throw new Error("Stream unavailable");
  }
  return response.body;
}

interface FrameMetadata {
  id?: string;
  ageMs: number;
}

function endsWithHeaderDelimiter(header: number[]): boolean {
  const n = header.length;
  return (
    n >= 4 &&
    header[n - 4] === 13 &&
    header[n - 3] === 10 &&
    header[n - 2] === 13 &&
    header[n - 1] === 10
  );
}

function parseHeader(header: number[]): {
  size: number;
  metadata: FrameMetadata;
} {
  const text = decoder.decode(new Uint8Array(header));
  const age = Number(/x-frame-age-ms:\s*(\d+)/i.exec(text)?.[1] ?? 0);
  const metadata: FrameMetadata = {
    id: /x-frame-id:[ \t]*([^\r\n]+)/i.exec(text)?.[1],
    ageMs: Number.isFinite(age) ? age : 0,
  };
  const size = Number(/content-length:\s*(\d+)/i.exec(text)?.[1]);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FRAME_BYTES) {
    throw new Error("Invalid MJPEG frame size");
  }
  return { size, metadata };
}

async function pumpFrames(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onFrame: (
    jpeg: Uint8Array<ArrayBuffer>,
    metadata: FrameMetadata,
  ) => Promise<void>,
) {
  let header: number[] = [];
  let frame: Uint8Array<ArrayBuffer> | null = null;
  let offset = 0;
  let metadata: FrameMetadata = { ageMs: 0 };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error("Video stream ended");
    }
    let cursor = 0;
    while (cursor < value.length) {
      if (frame) {
        const count = Math.min(frame.length - offset, value.length - cursor);
        frame.set(value.subarray(cursor, cursor + count), offset);
        offset += count;
        cursor += count;
        if (offset === frame.length) {
          await onFrame(frame, metadata);
          frame = null;
          offset = 0;
        }
        continue;
      }
      header.push(value[cursor++]);
      if (header.length > MAX_HEADER_BYTES) {
        throw new Error("Invalid MJPEG header");
      }
      if (endsWithHeaderDelimiter(header)) {
        const parsed = parseHeader(header);
        metadata = parsed.metadata;
        frame = new Uint8Array(parsed.size);
        header = [];
      }
    }
  }
}

export async function readMjpeg(
  body: ReadableStream<Uint8Array>,
  onFrame: (
    jpeg: Uint8Array<ArrayBuffer>,
    metadata: FrameMetadata,
  ) => Promise<void>,
) {
  const reader = body.getReader();
  try {
    await pumpFrames(reader, onFrame);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
