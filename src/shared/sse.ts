/** Reads a Server-Sent Events body, passing each `data:` payload on. Comment lines (OpenRouter keep-alives) are skipped. */
export async function readSSE(body: ReadableStream<Uint8Array>, onData: (data: string) => void, onChunk?: () => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const line = (raw: string) => {
    const l = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (l.startsWith("data:")) onData(l.slice(5).trimStart());
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      onChunk?.();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      lines.forEach(line);
    }
    line(buffer + decoder.decode());
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}
