import type { UiTheme } from '@hrvatko-jukebox/shared';

export function AppLogo({ size = 72 }: { size?: number }) {
  return (
    <img
      src="/icon-192.png"
      alt="Hrvatko Jukebox"
      width={size}
      height={size}
      className="mx-auto rounded-2xl"
    />
  );
}

export function applyTheme(theme: UiTheme | string | undefined): void {
  const next = theme === 'ocean' || theme === 'forest' || theme === 'light' || theme === 'amber' ? theme : 'amber';
  document.documentElement.dataset.theme = next;
}
