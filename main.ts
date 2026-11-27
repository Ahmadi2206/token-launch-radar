// Token Radar — the entrypoint.
//
// One job, in order: read the sealed DefiLlama snapshot, score it with the
// radar-2 model, write the ranked board and the offline dashboard, and
// finish with the dossier the judge reads. Everything the page shows comes
// from these files; the dashboard makes no network call of its own.
//
// How it is organised (so a reader can find the step they care about):
//   parseCli          — the two flags, --input and --output, and --help
//   findSnapshotFile  — a snapshot file, or a directory holding one
//   loadSnapshot      — bytes in, a checked Snapshot out
//   resetOutputDir    — wipe the output folder first, so a run is repeatable
//   writeBoardFiles   — board.json and the dashboard's data.js
//   stageAssets       — dashboard/ and screenshots/ copied into the output
//   writeDossier      — dossier.json, written last, from the finished output
//   main              — the steps in order, with the exit code
//
// The scoring itself is not here: lib/model.ts owns the model (the category
// multiples, the growth/age/breadth multipliers, the farm plans), and
// vendor/makefun-board.ts owns the dossier. This file only drives them.
//
// Run it twice and the output is byte-identical: the output folder is
// wiped before anything is written, the board is sorted by value then slug,
// and JSON is written with one fixed spelling.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, type BoardRow, type RadarData, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

// The dossier's caps, from the bounty: the text the judge reads, the
// screenshots, and the dashboard tree. buildDossier refuses rather than
// truncates when a cap is missed, so a failure here is loud, not silent.
const DOSSIER_TEXT_MAX_BYTES = 65_536;
const DOSSIER_SCREENSHOTS_MAX = 4;
const DOSSIER_SCREENSHOT_MAX_BYTES = 524_288;
const DOSSIER_DASHBOARD_MAX_FILES = 400;
const DOSSIER_DASHBOARD_MAX_BYTES = 4_194_304;

// A board needs at least this many screenshots, or there is no cover and
// no evidence the dashboard renders.
const MIN_SCREENSHOTS = 3;

// Where the snapshot lives when no flag is given, and where the output
// goes when neither a flag nor the environment says otherwise.
const DEFAULT_INPUT = '/input';
const DEFAULT_OUTPUT = '/output';
const INPUT_ENV_VAR = 'MAKEFUN_INPUT_DIR';
const OUTPUT_ENV_VAR = 'MAKEFUN_OUTPUT_DIR';

// The two flags this program takes, and the usage line shown for --help.
const USAGE = [
  'usage: node main.ts [--input <snapshot.json or directory>] [--output <directory>]',
  '',
  '  --input   the sealed snapshot file, or a directory holding snapshot.json',
  '            (default: $MAKEFUN_INPUT_DIR, else /input)',
  '  --output  the directory the board, dashboard and dossier are written to',
  '            (default: $MAKEFUN_OUTPUT_DIR, else /output)',
  '',
  'The output directory is wiped first, so running twice gives identical bytes.',
].join('\n');

/** The run's options, after the flags are read. */
interface RunOptions {
  input: string;
  output: string;
}

/** Stop the run with one line on stderr and a non-zero exit. */
function fail(message: string): never {
  console.error(`token-radar: ${message}`);
  process.exit(1);
}

/**
 * Read --input/--output (either `--flag value` or `--flag=value`) out of
 * argv. --help prints the usage and stops with success; anything unknown
 * stops the run, because a mistyped flag should never be silently ignored.
 */
function parseCli(argv: string[]): RunOptions {
  let input = process.env[INPUT_ENV_VAR] ?? DEFAULT_INPUT;
  let output = process.env[OUTPUT_ENV_VAR] ?? DEFAULT_OUTPUT;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    }
    const match = /^(--input|--output)(?:=(.*))?$/.exec(arg);
    if (match === null) fail(`unknown argument ${JSON.stringify(arg)} — see --help`);
    const flag = match[1]!;
    const inline = match[2];
    const value = inline !== undefined ? inline : argv[++i];
    if (value === undefined || value === '') fail(`${flag} needs a value — see --help`);
    if (flag === '--input') input = value;
    else output = value;
  }
  return { input, output };
}

/**
 * The snapshot file for an --input value: the file itself when it names a
 * file, snapshot.json inside it when it names a directory. A path that is
 * neither is a plain error, not a stack trace.
 */
function findSnapshotFile(input: string): string {
  const candidate = resolve(input);
  let stat;
  try {
    stat = statSync(candidate);
  } catch {
    fail(`no snapshot at ${candidate}: pass --input <snapshot.json or directory>`);
  }
  if (stat!.isDirectory()) {
    const inside = join(candidate, 'snapshot.json');
    if (!existsSync(inside)) fail(`no snapshot.json inside ${candidate}`);
    return inside;
  }
  if (stat!.isFile()) return candidate;
  fail(`${candidate} is neither a file nor a directory`);
}

/** The snapshot, parsed and checked by the model — never raw JSON. */
function loadSnapshot(path: string): Snapshot {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    fail(`cannot read the snapshot at ${path}`);
  }
  return parseSnapshot(text!);
}

/**
 * Empty the output directory without ever removing the directory itself.
 * Determinism starts here: a stale board.json or screenshot from an
 * earlier run must never survive into this one. The directory itself is
 * left in place on purpose — deleting it needs write permission on its
 * parent, which a grader running unprivileged may not have, even when
 * the directory itself is writable.
 */
function resetOutputDir(output: string): void {
  mkdirSync(output, { recursive: true });
  for (const entry of readdirSync(output)) {
    rmSync(join(output, entry), { recursive: true, force: true });
  }
}

/**
 * board.json (the ranked board, pretty-printed with one fixed spelling)
 * and data.js (the same data in the compact form the dashboard reads).
 * The board is checked before anything is written: a board that misses the
 * watchlist, breaks rank order or carries a bad farm step stops the run.
 */
function writeBoardFiles(output: string, board: BoardRow[], radar: RadarData, snapshot: Snapshot): void {
  const issue = boardIssue(board, snapshot);
  if (issue !== null) fail(`the board is not one the gate will take: ${issue}`);
  writeFileSync(join(output, 'board.json'), `${JSON.stringify(board, null, 2)}\n`, 'utf8');
  writeFileSync(join(output, 'data.js'), dataScript(radar), 'utf8');
}

/**
 * Copy dashboard/ and screenshots/ from the repository into the output,
 * and count the screenshots: fewer than three means the dashboard has no
 * cover and the dossier would refuse it anyway, so stop here with a clear
 * message instead of letting buildDossier fail later.
 */
function stageAssets(repoRoot: string, output: string): number {
  const dashboardSrc = join(repoRoot, 'dashboard');
  const screenshotsSrc = join(repoRoot, 'screenshots');
  if (!existsSync(dashboardSrc)) fail(`no dashboard/ beside main.ts at ${dashboardSrc}`);
  cpSync(dashboardSrc, join(output, 'dashboard'), { recursive: true });
  if (!existsSync(screenshotsSrc)) fail(`no screenshots/ beside main.ts at ${screenshotsSrc}`);
  cpSync(screenshotsSrc, join(output, 'screenshots'), { recursive: true });
  const shots = readdirSync(join(output, 'screenshots')).filter((name) => !name.startsWith('.'));
  if (shots.length < MIN_SCREENSHOTS) {
    fail(`screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}; the board needs at least ${MIN_SCREENSHOTS}`);
  }
  return shots.length;
}

/**
 * dossier.json, written last, from the finished output directory — the
 * dashboard and screenshots as they now stand, under the bounty caps.
 * It must be last: a dossier written before the assets were staged would
 * describe files that are not there yet.
 */
function writeDossier(output: string): void {
  const dossier = buildDossier(output, {
    text_max_bytes: DOSSIER_TEXT_MAX_BYTES,
    screenshots: { max: DOSSIER_SCREENSHOTS_MAX, max_bytes: DOSSIER_SCREENSHOT_MAX_BYTES },
    dashboard: { max_files: DOSSIER_DASHBOARD_MAX_FILES, max_bytes: DOSSIER_DASHBOARD_MAX_BYTES },
  });
  writeFileSync(join(output, 'dossier.json'), dossier);
}

/** The repository root: the directory this file lives in. */
function repoRoot(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/** The steps in order: flags, snapshot, score, write, stage, dossier. */
function main(): void {
  const options = parseCli(process.argv.slice(2));
  const snapshotPath = findSnapshotFile(options.input);
  const snapshot = loadSnapshot(snapshotPath);
  const { board, radar } = buildRadar(snapshot);
  const output = resolve(options.output);
  resetOutputDir(output);
  writeBoardFiles(output, board, radar, snapshot);
  const shots = stageAssets(repoRoot(), output);
  writeDossier(output);
  const top = board[0];
  console.log(
    `token-radar: ${board.length} rows from ${snapshot.protocols.length} protocols ` +
      `(watchlist ${snapshot.watchlist.length}, as of ${snapshot.as_of}) -> ${output}`,
  );
  if (top !== undefined) {
    console.log(`token-radar: rank 1 is ${top.name} at $${top.implied_value_usd.toLocaleString('en-US')} implied value; ${shots} screenshots staged`,
    );
  }
}

main();
