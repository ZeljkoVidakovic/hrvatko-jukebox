import { absoluteUrl } from '../api';

export function Cover({
  hash,
  title,
  artist,
  className,
}: {
  hash: string | null | undefined;
  title?: string | null;
  artist?: string | null;
  className?: string;
}) {
  if (hash) {
    return <img alt="" src={absoluteUrl(`/api/art/${hash}`)} className={`${className ?? ''} object-cover`} />;
  }
  const label = initials(title, artist);
  const hue = hueOf(`${title ?? ''} ${artist ?? ''}`);
  return (
    <div
      aria-hidden="true"
      className={`${className ?? ''} grid place-items-center font-semibold text-amber-50`}
      style={{
        background: `linear-gradient(145deg, hsl(${hue} 62% 38%), hsl(${(hue + 36) % 360} 48% 16%))`,
      }}
    >
      <span className="text-[0.7em] leading-none tracking-wide">{label}</span>
    </div>
  );
}

function initials(title?: string | null, artist?: string | null): string {
  const source = (title || artist || 'HJ').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '');
  return letters.toLocaleUpperCase() || 'HJ';
}

function hueOf(value: string): number {
  let hash = 0;
  for (const char of value) hash = (hash * 33 + char.charCodeAt(0)) % 360;
  return hash;
}
