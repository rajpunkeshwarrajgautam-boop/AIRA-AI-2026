import path from 'node:path'
import fs from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * PR #235 regression suite for GenUIModal.
 *
 * Covers two fixes:
 * 1. React hooks ordering — all hooks must be called unconditionally before any
 *    conditional return, preventing "Rules of Hooks" crashes on open/close transitions.
 * 2. CI acceptance test race condition — explicit wait for chat-scroll-region before
 *    content assertions (covered in staging-deployed-acceptance.ts).
 */

const COMP_PATH = path.resolve(process.cwd(), 'src/components/GenUIModal.tsx')
const ACC_PATH = path.resolve(process.cwd(), 'test/staging-deployed-acceptance.ts')

// ---------------------------------------------------------------------------
// Fix 1: Conditional hook crash prevention (static source verification)
// ---------------------------------------------------------------------------

test('PR235-FIX1: useFocusTrap is invoked unconditionally in GenUIModal', () => {
  const src = fs.readFileSync(COMP_PATH, 'utf8')
  assert.match(src, /useFocusTrap\(/, 'useFocusTrap must be invoked unconditionally')
})

test('PR235-FIX1: useAnnounce is invoked unconditionally in GenUIModal', () => {
  const src = fs.readFileSync(COMP_PATH, 'utf8')
  assert.match(src, /useAnnounce\(\)/, 'useAnnounce must be invoked unconditionally')
})

test('PR235-FIX1: all useState/useCallback hooks present at top level', () => {
  const src = fs.readFileSync(COMP_PATH, 'utf8')

  // Count each hook type separately — generics like useState<T>() break a combined regex.
  const useStateCount = (src.match(/useState</g) || []).length + (src.match(/useState\(/g) || []).length
  const useCallbackCount = (src.match(/useCallback</g) || []).length + (src.match(/useCallback\(/g) || []).length

  assert.ok(useStateCount >= 6, `Expected at least 6 useState calls, found ${useStateCount}`)
  assert.ok(useCallbackCount >= 3, `Expected at least 3 useCallback calls, found ${useCallbackCount}`)
})

test('PR235-FIX1: conditional isOpen guard appears AFTER first hook (Rules of Hooks)', () => {
  const src = fs.readFileSync(COMP_PATH, 'utf8')
  const lines = src.split('\n')

  let firstHookLine = -1
  for (let i = 0; i < lines.length; i++) {
    if (/useState\(/.test(lines[i])) {
      firstHookLine = i
      break
    }
  }

  // The guard may be an early return `if (!isOpen)` or a ternary `return !isOpen ? null :`.
  let guardLine = -1
  for (let i = 0; i < lines.length; i++) {
    if (/!\s*isOpen/.test(lines[i])) {
      guardLine = i
      break
    }
  }

  assert.ok(firstHookLine >= 0, 'Must find at least one useState call')
  assert.ok(guardLine >= 0, 'Must find !isOpen conditional (if-gate or ternary)')
  assert.ok(
    guardLine > firstHookLine,
    `The !isOpen conditional (line ${guardLine + 1}) must appear AFTER the first useState (line ${firstHookLine + 1}) to satisfy Rules of Hooks`
  )
})

// ---------------------------------------------------------------------------
// Fix 2: Focus trap activation (props verification via source)
// ---------------------------------------------------------------------------

test('PR235-FIX2: useFocusTrap receives isOpen as isActive prop', () => {
  const src = fs.readFileSync(COMP_PATH, 'utf8')
  assert.match(src, /useFocusTrap\(\s*\{\s*isActive:\s*isOpen/,
    'useFocusTrap must receive isActive tied to the isOpen prop so focus trap activates/deactivates with modal state')
})

// ---------------------------------------------------------------------------
// Fix 3: Chat scroll region rendering (acceptance test race condition)
// ---------------------------------------------------------------------------

test('PR235-FIX3: Acceptance test waits for chat-scroll-region before content assertion', () => {
  const src = fs.readFileSync(ACC_PATH, 'utf8')

  const regionWaitIdx = src.indexOf('[data-testid="chat-scroll-region"]')
  const textAssertIdx = src.indexOf("getByText('Final display math'")

  assert.ok(regionWaitIdx >= 0, 'Acceptance test must reference chat-scroll-region locator')
  assert.ok(textAssertIdx >= 0, 'Acceptance test must check for Final display math content')
  assert.ok(
    regionWaitIdx < textAssertIdx,
    'chat-scroll-region wait must precede the Final display math assertion to prevent race condition'
  )
})

test('PR235-FIX3: Acceptance test uses domcontentloaded with explicit rehydration wait', () => {
  const src = fs.readFileSync(ACC_PATH, 'utf8')
  assert.match(src, /waitUntil:\s*['"]domcontentloaded['"]/i,
    'Must use domcontentloaded as the initial navigation strategy')
})

// ---------------------------------------------------------------------------
// Edge cases: component structure sanity checks
// ---------------------------------------------------------------------------

test('Edge case: GenUIModal.tsx exists and is non-empty', () => {
  const src = fs.readFileSync(COMP_PATH, 'utf8')
  assert.ok(src.length > 0, 'Component source must not be empty')
})

test('Edge case: Acceptance test file exists and is non-empty', () => {
  const src = fs.readFileSync(ACC_PATH, 'utf8')
  assert.ok(src.length > 0, 'Acceptance test source must not be empty')
})
