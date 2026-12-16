import { useEffect, useState } from 'react';
import { api, staffApi } from '../api';
import { useI18n } from '../i18n';

type Entry = { name: string; path: string; hasAudio?: boolean; shortcut?: boolean };

export function FolderPicker({
  value,
  onSelect,
  staff = false,
}: {
  value: string;
  onSelect: (path: string) => void;
  staff?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [parent, setParent] = useState<string | null>(null);
  const [dirs, setDirs] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function load(next?: string) {
    const query = next ? `?path=${encodeURIComponent(next)}` : '';
    const call = staff ? staffApi : api;
    const data = await call< { path: string; parent: string | null; dirs: Entry[] }>(`/api/admin/fs/list${query}`);
    setCurrent(data.path);
    setParent(data.parent);
    setDirs(data.dirs);
  }

  useEffect(() => {
    if (!open) return;
    void load(value || undefined).catch((err: unknown) => setError(err instanceof Error ? err.message : t('couldNotConnect')));
  }, [open]);

  return (
    <>
      <button type="button" className="min-h-12 shrink-0 rounded-xl bg-stone-800 px-3 text-sm" onClick={() => setOpen(true)}>
        {t('browse')}
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
          <div className="flex max-h-[80vh] w-full max-w-lg flex-col gap-3 overflow-hidden rounded-2xl bg-stone-950 p-4">
            <p className="truncate text-sm text-amber-200/80">{current || t('thisComputer')}</p>
            {error ? <p className="text-sm text-red-200">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              {parent ? (
                <button type="button" className="min-h-12 rounded-xl bg-stone-800 px-3" onClick={() => void load(parent)}>
                  {t('up')}
                </button>
              ) : null}
              <button
                type="button"
                className="min-h-12 rounded-xl bg-amber-500 px-3 text-stone-950"
                onClick={() => {
                  if (current) onSelect(current);
                  setOpen(false);
                }}
              >
                {t('useFolder')}
              </button>
              <button type="button" className="min-h-12 rounded-xl bg-stone-800 px-3" onClick={() => setOpen(false)}>
                {t('common.back')}
              </button>
            </div>
            <ul className="min-h-0 flex-1 overflow-auto">
              {dirs.map((dir) => (
                <li key={dir.path}>
                  <button type="button" className="w-full py-2 text-left text-sm hover:text-amber-300" onClick={() => void load(dir.path)}>
                    {dir.name}
                    {dir.hasAudio ? <span className="text-amber-200/60"> · {t('hasAudio')}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
