// Dense forest on a screen so large that the GPU cannot draw it in time at first.
const app = await ready();
const e = app.engine;
app.fly();
app.mode = 'tour';
await app.nextLeg(2);
const rate = async (seconds) => {
  let [n, first, last] = [-1, 0, 0];
  for (const end = performance.now() + seconds * 1000; performance.now() < end; ) {
    last = await new Promise(requestAnimationFrame);
    first ||= last;
    n++;
  }
  return +((1000 * n) / (last - first)).toFixed(1);
};
const out = { before: await rate(1.4), from: `${e.width}x${e.height}` };
await nap(4200);
return JSON.stringify({ ...out, after: await rate(3), to: `${e.width}x${e.height}`, scale: +e.scale.toFixed(2) });
