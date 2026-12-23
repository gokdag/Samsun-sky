// The six landscapes of the tour in turn for 50 seconds: does the memory stay level?
const app = await ready();
app.fly();
const rounds = [];
for (const end = performance.now() + 50_000; performance.now() < end; ) {
  const most = { page: 0, graphics: 0 };
  for (let i = 0; i < 6; i++) {
    app.mode = 'tour';
    await app.nextLeg(i);
    await nap(250);
    const m = await host('memory');
    for (const k in most) most[k] = Math.max(most[k], m[k]);
  }
  rounds.push({ page_MB: most.page, graphics_MB: most.graphics, tiles_loaded: app.engine.store.stats.loaded, tiles_kept: app.engine.store.tiles.size });
}
return JSON.stringify({ quality: app.settings.quality, rounds });
