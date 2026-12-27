/**
 * Strict BRAWL activation & fair-play enforcement regression suite.
 *
 * Verifies:
 *   1. Cold getBrawlSettings() defaults to inactive (active=false, panelOpen=false, scanningEnabled=false).
 *   2. brawlAnalysisEngine.suggestMove() refuses to calculate when brawlActive=false.
 *   3. brawlAnalysisEngine.suggestMove() refuses to calculate on pvp_live boards.
 *   4. updateBrawlSettings({ active: false }) synchronously clears brawlLiveStore suggestion & board state.
 *   5. doesSuggestionMatchBoardFen() rejects mismatched FENs and wrong turns.
 *
 * Run: npx tsx scripts/test-brawl-activation.ts
 */

import assert from 'node:assert/strict';
import module from 'node:module';

if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    load(url, context, nextLoad) {
      if (/\.(png|jpe?g|webp|gif|svg|css|woff2?)$/i.test(url)) {
        return {
          format: 'module',
          shortCircuit: true,
          source: `export default ${JSON.stringify(url)};`,
        };
      }
      return nextLoad(url, context);
    },
  });
}

// Minimal localStorage polyfill for Node environment before importing browser modules.
const memStorage = new Map<string, string>();
const fakeLocalStorage = {
  getItem: (k: string) => memStorage.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memStorage.delete(k);
  },
  clear: () => {
    memStorage.clear();
  },
  key: (i: number) => Array.from(memStorage.keys())[i] ?? null,
  get length() {
    return memStorage.size;
  },
};

(globalThis as Record<string, unknown>).localStorage = fakeLocalStorage;
if (!(globalThis as Record<string, unknown>).window) {
  (globalThis as Record<string, unknown>).window = {
    localStorage: fakeLocalStorage,
    location: { pathname: '/', search: '', hash: '', origin: 'http://localhost:3000' },
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const WRONG_TURN_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';

async function main() {
  const prefs = await import('../src/services/brawlPreferences');
  const liveStore = await import('../src/services/brawlLiveStore');
  const engineMod = await import('../src/engine/brawlAnalysisEngine');
  const purpleViz = await import('../shared/purpleMoveVisualizer');

  const results: Array<{ name: string; pass: boolean; detail: string }> = [];

  async function runCase(name: string, fn: () => void | Promise<void>) {
    try {
      await fn();
      results.push({ name, pass: true, detail: 'ok' });
    } catch (err) {
      results.push({
        name,
        pass: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 1. Cold launch defaults
  await runCase('Cold launch defaults to OFF', () => {
    memStorage.clear();
    const s = prefs.getBrawlSettings();
    assert.equal(s.active, false, `Expected active=false, got ${s.active}`);
    assert.equal(s.panelOpen, false, `Expected panelOpen=false, got ${s.panelOpen}`);
    assert.equal(s.scanningEnabled, false, `Expected scanningEnabled=false, got ${s.scanningEnabled}`);
  });

  // 2. Engine refuses when brawlActive=false
  await runCase('Engine returns null when brawlActive=false', async () => {
    const res = await engineMod.brawlAnalysisEngine.suggestMove({
      fen: START_FEN,
      botId: 'bot_strategist_1800',
      brawlActive: false,
      boardContext: 'analysis',
    } as Parameters<typeof engineMod.brawlAnalysisEngine.suggestMove>[0]);
    assert.equal(res, null, `Expected null when BRAWL inactive, got ${JSON.stringify(res)}`);
  });

  // 3. Engine refuses on pvp_live even when brawlActive=true
  await runCase('Engine returns null on pvp_live', async () => {
    const res = await engineMod.brawlAnalysisEngine.suggestMove({
      fen: START_FEN,
      botId: 'bot_strategist_1800',
      brawlActive: true,
      boardContext: 'pvp_live',
    } as Parameters<typeof engineMod.brawlAnalysisEngine.suggestMove>[0]);
    assert.equal(res, null, `Expected null on pvp_live, got ${JSON.stringify(res)}`);
  });

  // 4. Deactivating synchronously clears brawlLiveStore
  await runCase('Deactivating BRAWL clears live store synchronously', () => {
    prefs.updateBrawlSettings({ active: true, scanningEnabled: true });
    liveStore.publishBrawlLiveSnapshot({
      phase: 'ready',
      detectedBoard: {
        id: 'b1',
        label: 'Test Board',
        platform: 'universal_screen',
        source: 'screen_capture',
        context: 'analysis',
        fen: START_FEN,
        turn: 'w',
        orientation: 'w',
        confidence: 95,
        isLivePvpLocked: false,
        fairPlayReason: null,
      } as unknown as NonNullable<import('../src/services/brawlLiveStore').BrawlLiveSnapshot['detectedBoard']>,
      statusMessage: 'Board ready',
      suggestion: {
        fen: START_FEN,
        uci: 'e2e4',
        san: 'e4',
        fromSquare: 'e2',
        toSquare: 'e4',
        piece: 'P',
        evalLabel: '+0.3',
        scoreCp: 30,
        depth: 8,
        botId: 'bot_strategist_1800',
        botName: 'Strategist',
        personality: 'balanced',
        isProvisional: false,
        computedAt: Date.now(),
      } as unknown as NonNullable<import('../src/services/brawlLiveStore').BrawlLiveSnapshot['suggestion']>,
      analyzing: true,
      justConfirmed: false,
    });

    // Sanity check: populated before deactivation
    const before = liveStore.getBrawlLiveSnapshot();
    assert.ok(before.suggestion !== null, 'Expected live suggestion before deactivation');

    prefs.updateBrawlSettings({ active: false });

    const after = liveStore.getBrawlLiveSnapshot();
    assert.equal(after.suggestion, null, `Expected suggestion cleared, got ${JSON.stringify(after.suggestion)}`);
    assert.equal(after.detectedBoard, null, `Expected detectedBoard cleared, got ${JSON.stringify(after.detectedBoard)}`);
  });

  // 5. doesSuggestionMatchBoardFen rejects mismatched FENs and wrong turns
  await runCase('doesSuggestionMatchBoardFen rejects mismatches & wrong turn', () => {
    assert.equal(purpleViz.doesSuggestionMatchBoardFen(START_FEN, START_FEN, 'w'), true);
    assert.equal(purpleViz.doesSuggestionMatchBoardFen(START_FEN, AFTER_E4_FEN, 'b'), false);
    assert.equal(purpleViz.doesSuggestionMatchBoardFen(START_FEN, WRONG_TURN_START_FEN, 'b'), false);
    assert.equal(purpleViz.doesSuggestionMatchBoardFen(null, START_FEN, 'w'), false);
    assert.equal(purpleViz.doesSuggestionMatchBoardFen(START_FEN, null, 'w'), false);
  });

  const failed = results.filter((r) => !r.pass);
  for (const r of results) {
    console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.name}${r.pass ? '' : ` — ${r.detail}`}`);
  }
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
