/**
 * mpv 0.38+ `loadfile` takes flags, then playlist index, then options.
 * Passing `start=0` as the fourth argument is parsed as the index and fails:
 * "The loadfile option must be an integer: start=0".
 */
export function loadfileCommand(file: string, flags: 'replace' | 'append' = 'replace', startMs?: number): Array<string | number> {
  if (flags === 'append') return ['loadfile', file, 'append'];
  if (startMs != null && startMs > 500) {
    return ['loadfile', file, 'replace', -1, `start=${(startMs / 1000).toFixed(3)}`];
  }
  return ['loadfile', file, 'replace', -1, 'start=0'];
}

export function playbackFailedMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return `Playback failed: ${text}`;
}
