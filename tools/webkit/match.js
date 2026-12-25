// The match in the stadium: into the bowl, beside a player with a real key event, the match camera, the floodlights, and on alone.
// webkit.mjs puts the take-off place in front, as SPOT.
const app = await ready();
const { matchday: m, engine: e, flight: f } = app;
const until = async (test, ms) => { const end = performance.now() + ms; while (!test() && performance.now() < end) await nap(30); return !!test(); };
const watch = async (part, ms) => {
  const gaps = [];
  let last = await new Promise(requestAnimationFrame);
  for (const end = performance.now() + ms; performance.now() < end; ) {
    const t = await new Promise(requestAnimationFrame);
    gaps.push(t - last);
    last = t;
  }
  out.flight.push({ part, per_s: +((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)).toFixed(1), worst: Math.round(Math.max(...gaps)), size: `${e.width}x${e.height}` });
};
const out = { checks: {}, flight: [] };
app.set('hour', 16);
// a real click: Safari allows no sound without one
const b = [...document.querySelectorAll('button')].find((x) => /^(Uçuşa başla|Start flying)$/.test(x.textContent)).getBoundingClientRect();
await host('click', { x: b.x + b.width / 2, y: b.y + b.height / 2 });
await nap(1200);
const t0 = performance.now();
app.spot(SPOT);
await until(() => !app.busy, 45000);
out.load_s = +((performance.now() - t0) / 1000).toFixed(1);
out.checks['the match is on when the picture opens'] = m.arena.ready && !app.busy;
out.checks['between the stands'] = f.info.hall;
await nap(1200);
await watch('over the pitch', 3500);
await host('key', { code: 15, text: 'r' });
out.checks['R takes the rider along with a player'] = await until(() => m.escort.player, 1500);
await watch('beside a player', 4500);
const [s, p] = [f.state, m.arena.game.players.find((q) => q === m.escort.player)];
out.checks['a few metres away'] = !!p && Math.hypot(s.vx, s.vy, s.vz) < 45 && f.info.contacts === 0;
await host('key', { code: 17, text: 't' });
out.checks['T shows the match camera'] = await until(() => m.watching && document.querySelector('.hud').classList.contains('watch'), 1500);
await watch('match camera', 5000);
app.set('hour', 21);
out.checks['the floodlights go on at night'] = await until(() => m.arena.flood > 0.99, 12000);
await watch('match camera at night', 4000);
await host('key', { code: 13, text: 'w' });
out.checks['a flight key brings the rider back to the broom'] = await until(() => !m.watching, 1500) && !!m.escort.player;
await nap(400);
await host('key', { code: 13, text: 'w' });
out.checks['and the next one away from the player'] = await until(() => !m.escort.player, 1500);
await watch('over the pitch at night', 2500);
out.checks['the crowd can be heard'] = app.wind.output?.ctx.state === 'running' && !!m.sound.made;
out.checks['no graphics error'] = e.renderer.getContext().getError() === 0;
return JSON.stringify(out);
