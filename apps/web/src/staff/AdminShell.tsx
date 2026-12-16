import { useEffect, useState, type ReactNode } from 'react';
import { adminToken, staffToken } from '../api';
import { AppLogo } from '../brand';
import { useI18n } from '../i18n';
import { Button } from '../ui/button';
import { RadioPanel } from '../radio/RadioPanel';
import {
  BannedNamesPanel,
  FloorPanel,
  MenuPanel,
  OrdersPanel,
  PendingGuests,
  SettingsPanel,
  SponsorsPanel,
  StaffAccounts,
  TokensPanel,
  TvsPanel,
} from './panels';

const NAV = [
  ['music', 'staff.musicQueue'],
  ['invite', 'staff.inviteGuests'],
  ['radio', 'staff.radio'],
  ['guests', 'staff.guests'],
  ['menu', 'staff.menuPromo'],
  ['sponsors', 'staff.sponsorsAds'],
  ['floor', 'staff.tablesFloor'],
  ['orders', 'staff.orders'],
  ['tokens', 'staff.tokensPay'],
  ['staff', 'staff.staffAccounts'],
  ['tvs', 'staff.tvs'],
  ['settings', 'staff.settings'],
] as const;

type Section = (typeof NAV)[number][0];

export function AdminShell({
  music,
  invite,
  initialSection = 'music',
}: {
  music: ReactNode;
  invite?: ReactNode;
  initialSection?: Section;
}) {
  const { t } = useI18n();
  const [section, setSection] = useState<Section>(initialSection);
  const [authed, setAuthed] = useState(() => Boolean(staffToken() || adminToken()));

  useEffect(() => {
    const admin = adminToken();
    if (admin && !staffToken()) localStorage.setItem('hj.staffToken', admin);
    setAuthed(Boolean(staffToken() || adminToken()));
  }, []);

  return (
    <section className="flex min-w-0 flex-col gap-4 overflow-x-hidden">
      <div className="flex items-center gap-3">
        <AppLogo size={48} />
        <h1 className="text-2xl font-semibold text-amber-100">Hrvatko Jukebox</h1>
      </div>
      {authed ? (
        <nav className="flex gap-2 overflow-x-auto overscroll-x-contain pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {NAV.map(([id, key]) => (
            <Button key={id} tone={section === id ? 'accent' : 'quiet'} type="button" onClick={() => setSection(id)}>
              {t(key)}
            </Button>
          ))}
        </nav>
      ) : null}
      {section === 'music' || !authed ? music : null}
      {authed && section === 'invite' ? invite : null}
      {authed && section === 'radio' ? <RadioPanel /> : null}
      {authed && section === 'guests' ? (
        <div className="flex flex-col gap-8">
          <PendingGuests badge />
          <BannedNamesPanel />
        </div>
      ) : null}
      {authed && section === 'menu' ? <MenuPanel /> : null}
      {authed && section === 'sponsors' ? <SponsorsPanel /> : null}
      {authed && section === 'floor' ? <FloorPanel /> : null}
      {authed && section === 'orders' ? <OrdersPanel /> : null}
      {authed && section === 'tokens' ? <TokensPanel /> : null}
      {authed && section === 'staff' ? <StaffAccounts /> : null}
      {authed && section === 'tvs' ? <TvsPanel /> : null}
      {authed && section === 'settings' ? <SettingsPanel /> : null}
    </section>
  );
}
