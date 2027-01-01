import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PricingModal } from '../src/components/PricingModal';

function Harness() {
  const [open, setOpen] = useState(true);
  const [plan, setPlan] = useState<'free' | 'plus' | 'pro'>('free');

  return (
    <>
      <button
        id="reopen-pricing"
        onClick={() => setOpen(true)}
      >
        Open pricing
      </button>

      <div id="current-plan">{plan}</div>

      <PricingModal
        isOpen={open}
        onClose={() => setOpen(false)}
        currentPlan={plan}
        initialCheckoutAvailable={true}
        onSubscriptionActivated={tier => {
          if (tier === 'plus' || tier === 'pro') {
            setPlan(tier);
          }
        }}
      />
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);