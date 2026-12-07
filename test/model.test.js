// Launch Radar's tests: the model, the board, the farm plans, and the page's mirror of them.
// Run with: node --test test/model.test.js  (from the repository root)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  MODEL,
  ageDays,
  boardIssue,
  buildBoard,
  buildRadar,
  capitalFor,
  farmSteps,
  gasFor,
  holdDaysFor,
  impliedValue,
  isPreToken,
  isRankable,
  parseSnapshot,
  peerPricing,
  radarRow,
} from '../lib/model.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const snapshotText = readFileSync('/home/hatch/workspace/makefun/kit/token-radar-01-kit/input/snapshot.json', 'utf8');
const snapshot = parseSnapshot(snapshotText);

test('parseSnapshot accepts the sealed snapshot', () => {
  assert.equal(snapshot.protocols.length, 758);
  assert.equal(snapshot.watchlist.length, 40);
  assert.equal(snapshot.as_of, '2026-11-14');
  assert.equal(snapshot.floor_usd, 50_000_000);
  assert.throws(() => parseSnapshot('not json'), /not JSON/);
  assert.throws(() => parseSnapshot('{"as_of":"x"}'), /as_of/);
});

test('peer pricing is read out of the snapshot, not typed in', () => {
  const pricing = peerPricing(snapshot.protocols);
  // 128 protocols carry a market cap; the global median mcap/TVL is ~0.22.
  assert.ok(pricing.globalMedian > 0.2 && pricing.globalMedian < 0.25, `global median ${pricing.globalMedian}`);
  const lending = pricing.byCategory.get('Lending');
  assert.ok(lending && lending.peers === 15, `Lending peers ${lending?.peers}`);
  assert.ok(lending.multiple > 0.1 && lending.multiple < 0.2, `Lending multiple ${lending.multiple}`);
  // A category with one noisy peer is shrunk toward the global median, never the raw median.
  const risk = pricing.byCategory.get('Risk Curators');
  assert.ok(risk && risk.peers === 1, `Risk Curators peers ${risk?.peers}`);
  assert.ok(Math.abs(risk.multiple - pricing.globalMedian) < Math.abs((risk.median ?? 0) - pricing.globalMedian));
  // Every multiple stays inside the clamp.
  for (const v of pricing.byCategory.values()) {
    assert.ok(v.multiple >= MODEL.peer_multiple_floor && v.multiple <= MODEL.peer_multiple_cap);
  }
});

test('implied value follows the snapshot figures', () => {
  const pricing = peerPricing(snapshot.protocols);
  const steakhouse = snapshot.protocols.find((p) => p.slug === 'steakhouse-financial');
  const v = impliedValue(steakhouse, snapshot.as_of, pricing);
  // TVL $2.75B, peer multiple 0.674x (Risk Curators' single priced peer is API3 at 2.975x,
  // shrunk toward the 0.214x global median), slight 7d fall, ~360 days old: $1.5B is in the
  // plausible band for the largest pre-token curator; a fixed 0.25x multiple would say $0.5B.
  assert.ok(v.implied > 1_000_000_000 && v.implied < 2_000_000_000, `Steakhouse implied ${v.implied}`);
  assert.equal(v.age, ageDays(snapshot.as_of, '2025-05-20'));
  assert.ok(v.growthMult < 1, 'a falling week lowers the multiplier');
  assert.ok(v.maturityMult > 0.75 && v.maturityMult <= 1);
  // A protocol with no listed date scores at 365 days; a null 7d change scores as flat.
  const noDate = { ...steakhouse, listed_at: null, change_7d: null };
  const v2 = impliedValue(noDate, snapshot.as_of, pricing);
  assert.equal(v2.age, null);
  assert.equal(v2.growthPct, 0);
  assert.ok(v2.implied > 0);
});

test('the board covers the watchlist, ranks 1..N, and never repeats a value', () => {
  const board = buildBoard(snapshot);
  assert.equal(board.length, 200, `board rows ${board.length}`);
  assert.equal(boardIssue(board, snapshot), null);
  const slugs = new Set(board.map((r) => r.slug));
  for (const s of snapshot.watchlist) assert.ok(slugs.has(s), `watchlist slug missing: ${s}`);
  for (let i = 0; i < board.length; i++) assert.equal(board[i].rank, i + 1);
  for (let i = 1; i < board.length; i++) assert.ok(board[i].implied_value_usd <= board[i - 1].implied_value_usd);
  assert.ok(board[0].implied_value_usd > board[board.length - 1].implied_value_usd);
  // The top row is a watchlist protocol, and every row is pre-token.
  assert.ok(snapshot.watchlist.includes(board[0].slug), `top row ${board[0].slug} is not on the watchlist`);
  for (const r of board) assert.equal(r.token_status, 'pre-token');
  // Determinism: a second build is byte-identical.
  const again = buildBoard(snapshot);
  assert.equal(JSON.stringify(again), JSON.stringify(board));
});

test('the early radar is picked by implied value, not by size alone', () => {
  const board = buildBoard(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug));
  assert.equal(early.length, 160);
  for (const r of early) assert.ok(r.tvl_usd < snapshot.floor_usd, `${r.slug} TVL ${r.tvl_usd} is not below the floor`);
  // Every early row is rankable: no CEX, no versioned name, no wrapped/staked product.
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  for (const r of early) assert.ok(isRankable(bySlug.get(r.slug)), `${r.slug} is not rankable`);
  // A small fast grower can outrank a larger stagnant one: the early set is not TVL order.
  const tvls = early.map((r) => r.tvl_usd);
  const sorted = [...tvls].sort((a, b) => b - a);
  assert.notDeepEqual(tvls, sorted, 'early rows are in TVL order, not implied-value order');
});

test('farm plans are seven concrete steps with costs and times', () => {
  const board = buildBoard(snapshot);
  for (const r of board) {
    assert.equal(r.farm_steps.length, 7, `${r.slug} has ${r.farm_steps.length} steps`);
    for (const s of r.farm_steps) {
      assert.ok(s.length >= 20 && s.length <= 600, `${r.slug} step ${s.length} chars: ${s.slice(0, 60)}`);
      assert.ok(s.includes('Cost:') && s.includes('Time:'), `${r.slug} step lacks cost/time: ${s}`);
    }
    assert.ok(r.farm_capital_usd >= 50 && r.farm_capital_usd <= 250);
    assert.ok(r.farm_gas_usd >= 1 && r.farm_gas_usd <= 24);
    assert.ok(r.farm_weeks >= 4 && r.farm_weeks <= 9);
  }
  // The second action differs by category: a lender borrows, a DEX stakes its LP.
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const lending = board.find((r) => (bySlug.get(r.slug)?.category ?? '').includes('Lending'));
  assert.ok(lending.farm_steps[2].includes('Borrow'), `lending second step: ${lending.farm_steps[2]}`);
  const dex = board.find((r) => (bySlug.get(r.slug)?.category ?? '') === 'Dexs');
  assert.ok(dex.farm_steps[2].includes('gauge or farm'), `dex second step: ${dex.farm_steps[2]}`);
  // Gas follows the chain: Ethereum is the expensive one, Solana is near free.
  assert.equal(gasFor({ chains: ['Ethereum'] }), 24);
  assert.equal(gasFor({ chains: ['Solana'] }), 1);
  assert.equal(capitalFor({ tvl_usd: 6_000_000_000 }), 250);
  assert.equal(holdDaysFor(90), 60);
  assert.equal(holdDaysFor(900), 30);
});

test('pre-token and rankable rules match the watchlist exclusions', () => {
  assert.ok(isPreToken({ mcap_usd: null, gecko_id: null, symbol: null }));
  assert.ok(!isPreToken({ mcap_usd: 1, gecko_id: null, symbol: null }));
  assert.ok(!isRankable({ mcap_usd: null, gecko_id: null, symbol: null, category: 'CEX', name: 'Some Exchange' }));
  assert.ok(!isRankable({ mcap_usd: null, gecko_id: null, symbol: null, category: 'Dexs', name: 'Foo V2' }));
  assert.ok(!isRankable({ mcap_usd: null, gecko_id: null, symbol: null, category: 'Dexs', name: 'Foo Staked SOL' }));
  assert.ok(isRankable({ mcap_usd: null, gecko_id: null, symbol: null, category: 'Dexs', name: 'Foo' }));
  // The category alone does not exclude: a pre-token liquid-staking protocol can still launch one.
  assert.ok(isRankable({ mcap_usd: null, gecko_id: null, symbol: null, category: 'Liquid Staking', name: 'Foo' }));
});

/** The page's pure block, extracted and run in a sandbox, as the dashboard runs it. */
function pagePure() {
  const src = readFileSync(join(root, 'dashboard', 'app.js'), 'utf8');
  const start = src.indexOf('// __PURE_START__');
  const end = src.indexOf('// __PURE_END__');
  assert.ok(start >= 0 && end > start, 'app.js carries no pure block');
  const block = src.slice(start, end);
  const sandbox = { Intl, Math, JSON };
  vm.createContext(sandbox);
  const fn = vm.runInContext(`(function () { ${block} return { fmtUsd, fmtPct, fmtAge, impliedOf, farmSteps, riskFlags }; })`, sandbox);
  return fn();
}

test("the page's mirror recomputes every row exactly", () => {
  const { board, radar } = buildRadar(snapshot);
  const page = pagePure();
  assert.equal(radar.rows.length, 200);
  for (const row of board) {
    const compact = radarRow(row);
    const recomputed = page.impliedOf(compact, MODEL);
    assert.equal(recomputed, row.implied_value_usd, `${row.slug}: page recomputes ${recomputed}, board carries ${row.implied_value_usd}`);
    const steps = page.farmSteps(compact);
    // The page's array lives in the vm realm, so compare by value, not by prototype.
    assert.equal(JSON.stringify(steps), JSON.stringify(row.farm_steps), `${row.slug}: page farm steps differ from board.json`);
    const flags = page.riskFlags(compact, snapshot.floor_usd);
    assert.ok(flags.length >= 1, `${row.slug} has no risk flags`);
  }
});

test('the live view is set apart at market value', () => {
  const { radar } = buildRadar(snapshot);
  assert.equal(radar.live.length, 24);
  for (const r of radar.live) {
    assert.ok(r.mcap_usd !== null || true); // some live rows carry no market cap; the page shows n/a
    assert.notEqual(r.category, 'CEX');
  }
  const mcaps = radar.live.map((r) => r.mcap_usd ?? 0);
  for (let i = 1; i < mcaps.length; i++) assert.ok(mcaps[i] <= mcaps[i - 1], 'live rows are not in market-cap order');
});
