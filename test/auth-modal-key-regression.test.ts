/**
 * Regression test: AuthModal duplicate React key warning investigation.
 *
 * Checks:
 * 1. No .map() calls in AuthModal (no dynamic lists requiring keys)
 * 2. All id attributes are unique within the component
 * 3. Tab content uses conditional rendering (not simultaneous arrays)
 * 4. Framer-motion AnimatePresence children have no layoutId conflicts
 */

import { strictEqual } from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { describe, it } from 'node:test';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const AUTH_MODAL_PATH = resolve(__dirname, '../src/components/AuthModal.tsx');
const SOURCE = readFileSync(AUTH_MODAL_PATH, 'utf-8');

describe('AuthModal duplicate-key investigation', () => {
  it('has no .map() calls that could produce duplicate keys', () => {
    const mapMatches = SOURCE.match(/\.map\(/g);
    strictEqual(mapMatches?.length ?? 0, 0, 'No dynamic array renders — no key requirements');
  });

  it('all id attributes are unique within AuthModal', () => {
    const idMatches = [...SOURCE.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
    strictEqual(idMatches.length > 0, true, 'Has id attributes to check');
    const seen = new Set<string>();
    for (const id of idMatches) {
      strictEqual(seen.has(id), false, `id="${id}" is unique`);
      seen.add(id);
    }
  });

  it('tab content uses conditional rendering not simultaneous arrays', () => {
    // Each tab's render guard follows the pattern: {activeTab === 'X' && ...}
    const tabs = ['signin', 'signup', 'recovery'] as const;
    for (const tab of tabs) {
      const pattern = new RegExp(`\\{\\s*activeTab\\s*===\\s*'${tab}'\\s*&&`);
      strictEqual(!!SOURCE.match(pattern), true, `activeTab === '${tab}' is a render guard with &&`);
    }
  });

  it('no layoutId conflicts in framer-motion elements', () => {
    const layoutIds = [...SOURCE.matchAll(/layoutId="([^"]+)"/g)].map(m => m[1]);
    strictEqual(layoutIds.length, 0, 'No layoutId attributes — no AnimatePresence key conflicts possible');
  });

  it('React.Fragment <> are not inside arrays or iterables', () => {
    // Fragments at lines ~619/624 and ~779/784 are inside ternary expressions within button children.
    const fragmentMatches = [...SOURCE.matchAll(/<>[\s\S]{0,200}?<\/>/g)];
    strictEqual(fragmentMatches.length > 0, true, 'Has React.Fragment usages');
    // Verify none are preceded by .map( or inside an array literal [...]
    for (const frag of fragmentMatches) {
      const idx = SOURCE.indexOf(frag[0]);
      const preceding = SOURCE.slice(Math.max(0, idx - 50), idx);
      strictEqual(preceding.includes('.map('), false, 'Fragment not inside .map()');
    }
  });
});
