import React from 'react';
import { createRoot } from 'react-dom/client';
import { AccountBillingModal } from '../src/components/AccountBillingModal';
import { SettingsModal } from '../src/components/SettingsModal';
import { DEFAULT_SETTINGS } from '../src/utils/constants';
import { neonAuth } from '../src/lib/neonAuth';

const params = new URLSearchParams(location.search);
const panel = params.get('panel') || 'account';
const tier = params.get('tier') === 'free' ? 'free' : 'pro';

neonAuth.saveSession({
  user: {
    id: 'principal_c_browser',
    name: 'Synthetic Billing User',
    email: 'billing-fixture@example.invalid'
  },
  token: 'bff_session',
  csrfToken: 'synthetic-browser-csrf'
} as any);

function Harness() {
  if (panel === 'settings') {
    return (
      <SettingsModal
        isOpen={true}
        onClose={() => {}}
        settings={DEFAULT_SETTINGS}
        onSaveSettings={() => {}}
        conversations={[]}
        projects={[]}
        onImportData={() => {}}
        onClearAll={() => {}}
        initialTab="plan"
        userTier={tier}
      />
    );
  }

  return (
    <AccountBillingModal
      isOpen={true}
      onClose={() => {}}
      onOpenPricing={() => {}}
    />
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);