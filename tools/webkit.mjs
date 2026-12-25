// Tries the app in the engine of Safari: controls with real mouse and key events, the tour, top speed, bridges and sights, an overload, Yelkovan, bad weather, the match in the stadium and the statues.
//   node tools/webkit.mjs [controls|flight|places|overload|greeting|weather|match|statues|live|memory]
// Without a part it does the first eight, in about five minutes. `live` asks the real weather services once, `memory` takes another minute.
// Needs macOS with the Xcode command line tools and the running app (npm run dev, or its address in SKY_URL).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SPOTS } from '../src/app/spots.ts';

const url = new URL(process.env.SKY_URL ?? 'http://localhost:5188/');
const part = (name) => !process.argv[2] || process.argv[2] === name;
const here = join(import.meta.dirname, 'webkit');
const bin = join(import.meta.dirname, '..', 'data-cache', 'webkit');
mkdirSync(bin, { recursive: true });
const build = (command, options, source, target) => {
  const [from, to] = [join(here, source), join(bin, target)];
  if ((statSync(to, { throwIfNoEntry: false })?.mtimeMs ?? 0) < statSync(from).mtimeMs) execFileSync(command, [...options, from, '-o', to], { stdio: 'inherit' });
};
build('swiftc', ['-O'], 'driver.swift', 'driver');
build('clang', ['-dynamiclib', '-O2', '-framework', 'CoreGraphics'], 'still.c', 'still.dylib');

let faults = 0;
const check = (name, ok) => {
  if (!ok) faults++;
  console.log(`  ${ok ? '✓' : '✘'} ${name}`);
};
const run = (script, size, seconds, ...more) => {
  url.searchParams.set('live', script === 'live.js' ? '1' : '0'); // measurements need the same sky every time
  const r = spawnSync(join(bin, 'driver'), [url.href, resolve(here, script), size, String(seconds), ...more], { encoding: 'utf8', env: { ...process.env, DYLD_INSERT_LIBRARIES: join(bin, 'still.dylib') } });
  const lines = r.stdout.trim().split('\n');
  const errors = lines.filter((l) => l.startsWith('page error'));
  for (const l of errors) console.log(`  ${l}`);
  check('no errors on the page', errors.length === 0);
  const result = lines.find((l) => l.startsWith('result: '));
  return result ? JSON.parse(result.slice(8)) : null;
};

if (part('controls')) {
  console.log('Controls');
  for (const [name, ok] of Object.entries(run('input.js', '1280x720', 45) ?? { 'the check came to its end': false })) check(name, ok);
}

if (part('flight')) {
  console.log('Flight, window 1512 x 860 on a Retina display');
  const r = run('fly.js', '1512x860', 80, 'visible');
  if (r) {
    console.log(`  complete landscape after ${r.ready_s.toFixed(1)} s; memory: page ${r.memory.page} MB, graphics process ${r.memory.graphics} MB`);
    console.table(r.tour);
    console.table(r.fast);
  }
  check('the finest ground is there in every picture at top speed', !!r?.fast.every((f) => f.terrain > 0.99 && f.detail > 0.99));
  check('no tile failed, no graphics error', r?.failed === 0 && r?.gl === 0);
}

if (part('places')) {
  console.log('Bridges, the airport and the sights, window 1512 x 860 on a Retina display');
  const script = join(bin, 'places.js');
  writeFileSync(script, `const SPOTS = ${JSON.stringify(SPOTS.filter((s) => s.famous))};\n${readFileSync(join(here, 'places.js'), 'utf8')}`);
  const r = run(script, '1512x860', 75, 'visible');
  if (r) {
    console.table(r.flight);
    console.log(`  inside the tunnel after ${r.tunnel_s} s, contacts: ${r.contacts}`);
  }
  check('the broom flies into the Havza tunnel by itself', !!r?.tunnel_s && r.contacts === 0);
  check('no tile failed, no graphics error', r?.failed === 0 && r?.gl === 0);
}

if (part('overload')) {
  console.log('Overload, window 2560 x 1440 on a Retina display');
  const r = run('load.js', '2560x1440', 40, 'visible');
  if (r) console.log(`  ${r.before} pictures per second at ${r.from}, then ${r.after} at ${r.to}`);
  check('the resolution gives way until the flight is fluid', !!r && (r.after > 57 || r.scale <= 0.56));
}

if (part('greeting')) {
  console.log('Yelkovan, window 1512 x 860 on a Retina display');
  const r = run('greet.js', '1512x860', 75, 'visible');
  if (r) console.table(r.flight);
  for (const [name, ok] of Object.entries(r?.checks ?? { 'the check came to its end': false })) check(name, ok);
}

if (part('weather')) {
  console.log('Weather, window 1512 x 860 on a Retina display');
  const r = run('weather.js', '1512x860', 60, 'visible');
  if (r) console.table(r.flight);
  check('no picture is held up when rain or snow begins', !!r && r.flight.every((f) => f.begins_ms < 60));
  check('no graphics error', r?.gl === 0);
}

if (part('match')) {
  console.log('The match in the stadium, window 1512 x 860 on a Retina display');
  const script = join(bin, 'match.js');
  writeFileSync(script, `const SPOT = ${JSON.stringify(SPOTS.find((s) => s.id === 'mac'))};\n${readFileSync(join(here, 'match.js'), 'utf8')}`);
  const r = run(script, '1512x860', 90, 'visible');
  if (r) {
    console.log(`  everything there after ${r.load_s} s`);
    console.table(r.flight);
  }
  for (const [name, ok] of Object.entries(r?.checks ?? { 'the check came to its end': false })) check(name, ok);
}

if (part('statues')) {
  console.log('The statues, window 1512 x 860 on a Retina display');
  const script = join(bin, 'statues.js');
  writeFileSync(script, `const VIEWS = ${readFileSync(join(import.meta.dirname, 'statues.json'), 'utf8')};\n${readFileSync(join(here, 'statues.js'), 'utf8')}`);
  const r = run(script, '1512x860', 90, 'visible');
  if (r) console.table(r.flight);
  for (const [name, ok] of Object.entries(r?.checks ?? { 'the check came to its end': false })) check(name, ok);
}

if (process.argv[2] === 'live') {
  const r = run('live.js', '1280x720', 40);
  if (r) console.log(`  ${JSON.stringify(r)}`);
  check('the weather of this moment is in the sky', r?.state === 'live');
}

if (process.argv[2] === 'memory') {
  const r = run('memory.js', '1280x720', 90);
  if (r) {
    console.log(`Highest memory in each round of the tour, quality ${r.quality}`);
    console.table(r.rounds);
  }
  check('the memory stays level', !!r && r.rounds.at(-1).page_MB < r.rounds[0].page_MB * 1.15);
}
process.exit(faults ? 1 : 0);
