import type { PartyMode } from '@hrvatko-jukebox/shared';
import { useI18n } from '../i18n';

const OPTIONS: { mode: PartyMode; label: 'personal' | 'party' | 'barMode'; hint: 'modePersonalHint' | 'modePartyHint' | 'modeBarHint' }[] = [
  { mode: 'personal', label: 'personal', hint: 'modePersonalHint' },
  { mode: 'party', label: 'party', hint: 'modePartyHint' },
  { mode: 'bar', label: 'barMode', hint: 'modeBarHint' },
];

export function ModeSwitch({
  value,
  onChange,
}: {
  value: PartyMode;
  onChange: (mode: PartyMode) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('jukebox.partyMode')}>
        {OPTIONS.map((option) => (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={value === option.mode}
            className={`min-h-12 min-w-[6.5rem] flex-1 rounded-xl px-3 text-sm font-medium ${
              value === option.mode ? 'bg-amber-500 text-stone-950' : 'bg-stone-900 text-amber-100'
            }`}
            onClick={() => onChange(option.mode)}
          >
            {t(option.label)}
          </button>
        ))}
      </div>
      <p className="text-sm text-amber-100/70">{t(OPTIONS.find((option) => option.mode === value)?.hint ?? 'modePartyHint')}</p>
    </div>
  );
}
