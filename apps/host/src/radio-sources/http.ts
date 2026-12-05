const MAX_BYTES = 10 * 1024 * 1024;

export async function fetchCapped(url: string, version: string, timeoutMs = 20_000): Promise<{ status: number; text: string; json: unknown }> {
  const response = await fetch(url, {
    headers: { 'user-agent': `HrvatkoJukebox/${version}`, accept: 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const reader = response.body?.getReader();
  if (!reader) return { status: response.status, text: '', json: null };
  const chunks: Buffer[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error('Response is larger than 10 MB');
    }
    chunks.push(Buffer.from(value));
  }
  const text = Buffer.concat(chunks).toString('utf8');
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    json = null;
  }
  return { status: response.status, text, json };
}
