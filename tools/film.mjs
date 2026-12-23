// Records the short film from the running app, one finished picture at a time, and cuts it together.
//   node tools/film.mjs stills [shot,shot] [n]        contact sheet of n moments per shot -> data-cache/film/stills.jpg
//   node tools/film.mjs shots [shot,shot] [moments]   renders shots to data-cache/film/<n>-<id>.mkv (1920x1080, 60 fps)
//   node tools/film.mjs cut                           joins shots, adds data-cache/film/score.wav, writes artifacts/
//   node tools/film.mjs poster [shot] [second] [out]  one picture of a ride with the title -> artifacts/samsun-sky-thumbnail.png
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launch, URL_BASE } from './browser.mjs';
const [mode = 'stills', which = '', count] = process.argv.slice(2);
const OUT = 'data-cache/film';
const FPS = 60;
const [W, H] = (process.env.SIZE ?? '1920x1080').split('x').map(Number);
mkdirSync(OUT, { recursive: true });
mkdirSync('artifacts', { recursive: true });

async function studio() {
  const s = await launch({ width: 1280, height: 720, uncapped: true });
  await s.page.goto(`${URL_BASE}?film=studio&size=${W}x${H}&quality=${process.env.Q ?? 'ultra'}`);
  await s.page.waitForFunction(() => globalThis.__film || globalThis.__skyError, null, { timeout: 60000 });
  const err = await s.page.evaluate(() => globalThis.__skyError);
  if (err) throw new Error(err);
  s.meta = await s.page.evaluate(() => ({ shots: __film.shots, dissolve: __film.dissolve }));
  return s;
}
const pick = (shots) => (which ? which.split(',').map((x) => (/^\d+$/.test(x) ? Number(x) : shots.findIndex((s) => s.id === x))) : shots.map((_, i) => i));

if (mode === 'stills') {
  const { browser, page, meta, errors } = await studio();
  const n = Number(count ?? 3);
  const files = [];
  for (const i of pick(meta.shots)) {
    const end = meta.shots[i].seconds;
    const times = Array.from({ length: n }, (_, k) => (n === 1 ? end / 2 : 0.05 + ((end - 0.1) * k) / (n - 1)));
    const from = performance.now();
    const imgs = await page.evaluate(([a, b]) => __film.stills(a, b), [i, times]);
    imgs.forEach((d, k) => {
      const f = `${OUT}/still-${i}-${k}.jpg`;
      writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
      files.push(f);
    });
    console.log(`${meta.shots[i].id}: ${((performance.now() - from) / 1000).toFixed(1)} s`);
  }
  for (const e of [...new Set(errors)].slice(0, 4)) console.log(e.slice(0, 600));
  await browser.close();
  const args = files.flatMap((f) => ['-i', f]);
  const cells = files.map((_, k) => `[${k}:v]scale=${Math.round(2000 / n)}:-2[v${k}]`).join(';');
  const rows = Math.ceil(files.length / n);
  const cw = Math.round(2000 / n);
  const ch = Math.round((cw * H) / W / 2) * 2;
  const lay = files.map((_, k) => `${(k % n) * cw}_${Math.floor(k / n) * ch}`).join('|');
  if (files.length > 1) execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, '-filter_complex', `${cells};${files.map((_, k) => `[v${k}]`).join('')}xstack=inputs=${files.length}:layout=${lay}:fill=black`, '-q:v', '3', `${OUT}/stills.jpg`]);
  console.log(`${files.length} pictures, ${rows} rows`);
} else if (mode === 'shots') {
  const { browser, page, meta, errors } = await studio();
  const moments = Number(count ?? 8);
  for (const i of pick(meta.shots)) {
    const { id, seconds } = meta.shots[i];
    const frames = Math.round((seconds + meta.dissolve) * FPS);
    const file = `${OUT}/${i}-${id}.mkv`;
    const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv444p10le', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '8', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file], { stdio: ['pipe', 'inherit', 'inherit'] });
    let got = 0;
    const from = performance.now();
    const server = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      if (req.method === 'OPTIONS') return res.writeHead(204, { 'Access-Control-Allow-Headers': '*' }).end();
      const parts = [];
      req.on('data', (d) => parts.push(d));
      req.on('end', () => {
        const b = Buffer.concat(parts);
        if (b.length !== W * H * 4) return res.writeHead(400).end();
        got++;
        if (got % 60 === 0) console.log(`${id}: ${got}/${frames}, ${((performance.now() - from) / got).toFixed(0)} ms per picture`);
        if (enc.stdin.write(b)) res.writeHead(200).end();
        else enc.stdin.once('drain', () => res.writeHead(200).end());
      });
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const speeds = await page.evaluate((a) => __film.render(...a), [i, FPS, moments, frames, `http://127.0.0.1:${server.address().port}/`]);
    server.close();
    enc.stdin.end();
    await new Promise((r) => enc.once('close', r));
    writeFileSync(`${OUT}/${i}-${id}.json`, JSON.stringify({ id, fps: FPS, frames: got, speeds }));
    console.log(`${file}: ${got} pictures in ${((performance.now() - from) / 1000).toFixed(0)} s`);
  }
  for (const e of [...new Set(errors)].slice(0, 4)) console.log(e.slice(0, 600));
  await browser.close();
} else if (mode === 'poster') {
  const { browser, page, meta } = await studio();
  const [i] = pick(meta.shots).concat(1);
  const png = await page.evaluate(async ([shot, at]) => {
    const [still] = await __film.stills(shot, [at], false);
    const img = new Image();
    img.src = still;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d');
    c.drawImage(img, 0, 0);
    const u = img.height / 1080;
    const line = (text, font, x, y, blur, align = 'left') => {
      Object.assign(c, { font, textAlign: align, fillStyle: '#fff', shadowColor: 'rgba(6, 18, 26, 0.65)', shadowBlur: blur * u });
      c.fillText(text, x, y);
    };
    c.letterSpacing = `${-1 * u}px`;
    line('SAMSUN SKY', `800 ${138 * u}px "Sofia Sans Semi Condensed Variable"`, 82 * u, img.height - 134 * u, 30);
    c.letterSpacing = '0px';
    line('Samsun’un gerçek coğrafyası üzerinde, süpürgeyle serbest uçuş', `italic 400 ${27.5 * u}px "Source Serif 4 Variable"`, 88 * u, img.height - 86 * u, 16);
    line('Contains modified Copernicus Sentinel data 2026  ·  © OpenStreetMap contributors', `500 ${19 * u}px "Sofia Sans Semi Condensed Variable"`, 88 * u, img.height - 40 * u, 8);
    return c.canvas.toDataURL('image/png');
  }, [i, Number(count ?? 1.5)]);
  await browser.close();
  const file = process.argv[5] ?? 'artifacts/samsun-sky-thumbnail.png';
  writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
  console.log(file);
} else if (mode === 'cut') {
  const { browser, meta } = await studio();
  await browser.close();
  const files = meta.shots.map((s, i) => `${OUT}/${i}-${s.id}.mkv`);
  const x = meta.dissolve;
  let graph = files.map((_, i) => `[${i}:v]settb=AVTB,setpts=PTS-STARTPTS,format=yuv444p10le[s${i}]`).join(';');
  let at = 0;
  let last = 's0';
  for (let i = 1; i < files.length; i++) {
    at += meta.shots[i - 1].seconds;
    graph += `;[${last}][s${i}]xfade=transition=fade:duration=${x}:offset=${at.toFixed(3)}[x${i}]`;
    last = `x${i}`;
  }
  const total = meta.shots.reduce((s, y) => s + y.seconds, 0) + x;
  graph += `;[${last}]fade=t=in:st=0:d=0.5,fade=t=out:st=${(total - 0.7).toFixed(3)}:d=0.7,setsar=1,format=yuv420p[v]`;
  const score = `${OUT}/score.wav`;
  const sound = existsSync(score);
  execFileSync('ffmpeg', ['-v', 'error', '-stats', '-y', ...files.flatMap((f) => ['-i', f]), ...(sound ? ['-i', score] : []), '-filter_complex', graph, '-map', '[v]', ...(sound ? ['-map', `${files.length}:a`, '-c:a', 'aac', '-b:a', '256k'] : []), '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-t', total.toFixed(3), 'artifacts/samsun-sky-demo.mp4'], { stdio: ['ignore', 'inherit', 'inherit'] });
  console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size,bit_rate:stream=codec_name,profile,width,height,r_frame_rate,pix_fmt,nb_frames,sample_rate,channels', '-of', 'json', 'artifacts/samsun-sky-demo.mp4']).toString());
}
