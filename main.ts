// Signal v3 — Token Launch Radar: main.ts (Node 22, standard library only).
//
// Pipeline, in order:
//   1. Read the sealed snapshot (/input/snapshot.json, or --input <path|dir>).
//   2. Score every rankable protocol that records no token with lib/model.ts and build
//      the ranked board; refuse to write anything if the board fails boardIssue().
//   3. Write /output/board.json (the ranked rows the gate reads).
//   4. Write the dashboard's data as /output/data.js (window.RADAR), so the page renders
//      with no network and the screenshots show exactly what the board claims.
//   5. Copy dashboard/ and screenshots/ into /output.
//   6. Write /output/dossier.json with buildDossier from vendor/makefun-board.ts.
//
// Local run: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot } from './lib/data.ts';
import { boardIssue, buildRadar, dataScript } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`signal v3: ${message}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}`);
const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`board refused: ${issue}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

function copyFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFlat(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyFlat(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} files: need 3 or 4`);
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) fail(`bad screenshot name ${name}`);
}

writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: DASHBOARD_CAPS,
  }),
);

const top = board[0]!;
const highConf = board.filter((r) => r.confidence === 'High').length;
const globalPriced = board.filter((r) => r.model.uses_global).length;
process.stdout.write(
  `signal v3: model ${radar.model_version}, global multiple x${radar.global_multiple}, peer-ratio cap x${radar.ratio_cap}, ${highConf} high-confidence rows, ${globalPriced} rows priced on the global median (fewer than 3 peers)\n` +
  `signal v3: ${snapshot.protocols.length} protocols in snapshot, ${snapshot.watchlist.length} on the watchlist\n` +
    `signal v3: board ${board.length} rows (${radar.early_size} beyond the watchlist, ${radar.live_size} already-trading shown separately)\n` +
    `signal v3: rank 1 is ${top.name} at $${top.implied_value_usd} implied, evidence range $${top.range_low_usd}-$${top.range_high_usd} (TVL $${top.tvl_usd} x ${top.model.category_multiple} category, x${top.model.growth_multiplier} growth, x${top.model.maturity_multiplier} maturity)\n` +
    `signal v3: wrote board.json, data.js, dashboard/, screenshots/ (${shots.length}) and dossier.json to ${outDir}\n`,
);
