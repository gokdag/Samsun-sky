// Meets Yelkovan: the first appearance, the greeting with a real key event, the farewell. The chase itself is left out.
const app = await ready();
const { meeting: m, flight: f, engine: e } = app;
const y = m.yelkovan;
const until = async (test, ms) => { const end = performance.now() + ms; while (!test() && performance.now() < end) await nap(30); return !!test(); };
const watch = async (test, ms) => {
  const gaps = [];
  let last = await new Promise(requestAnimationFrame);
  for (const end = performance.now() + ms; performance.now() < end && !test(); ) {
    const t = await new Promise(requestAnimationFrame);
    gaps.push(t - last);
    last = t;
  }
  return { per_s: +((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)).toFixed(1), worst: Math.max(...gaps) };
};
const out = { checks: {}, flight: [] };
const made = await until(() => m.companion.figure, 15000);
out.checks['Yelkovan is ready while the menu is up'] = made && app.mode === 'menu';
await nap(400);
const b = [...document.querySelectorAll('button')].find((x) => /^(Uçuşa başla|Start flying)$/.test(x.textContent)).getBoundingClientRect();
await host('click', { x: b.x + b.width / 2, y: b.y + b.height / 2 });
await nap(1500);
m.wait = 0;
out.checks['Yelkovan comes from behind'] = await until(() => y.here, 2000) && y.behind;
out.flight.push({ part: 'sweeping past', ...(await watch(() => y.mood !== 'pass', 14000)) });
out.checks['and overtakes the rider'] = !y.behind;
// skip the chase: Yelkovan already trusts the rider
const s = f.state;
y.mood = 'calm';
y.flight.place(s.x + Math.sin(s.heading) * 24, s.y + 1, s.z - Math.cos(s.heading) * 24, s.heading, f.info.speed);
y.at = y.flight.state;
out.checks['close by, the prompt appears'] = await until(() => document.querySelector('.ask').classList.contains('on'), 2000);
await host('key', { code: 14, text: 'e' });
out.checks['E greets, and Yelkovan answers'] = await until(() => y.mood === 'greet', 500);
out.flight.push({ part: 'greeting', ...(await watch(() => y.mood !== 'greet', 9000)) });
out.checks['with a few words'] = document.querySelector('.speech q').textContent.length > 10;
out.checks['the bells can be heard'] = m.host.wind.output?.ctx.state === 'running';
out.checks['the meeting is remembered'] = JSON.parse(localStorage['samsun-sky']).met === 1;
out.checks['then Yelkovan leaves'] = y.mood === 'leave' && await until(() => !y.here, 25000);
out.checks['no graphics error'] = e.renderer.getContext().getError() === 0;
return JSON.stringify(out);
