// Waits for the real weather and says what came.
const app = await ready();
const l = app.live;
const end = performance.now() + 25000;
while (l.state === 'wait' && performance.now() < end) await nap(50);
const s = app.flight.state;
const w = app.weather().at?.(s.x, s.z);
return JSON.stringify({ state: l.state, after_ms: Math.round(performance.now()), model: l.now?.model && new Date(l.now.model).toISOString(), satellite: l.now?.satellite && new Date(l.now.satellite).toISOString(), airports: l.now?.airports.map((a) => a.id).join(' '), here: w && `${w.kind} ${w.temp.toFixed(1)}`, kept: localStorage.getItem('samsun-sky-weather')?.length });
