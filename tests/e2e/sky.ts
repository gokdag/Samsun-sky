import { test as base, expect, type Page } from '@playwright/test';
import type { App } from '../../src/app/App.ts';
import { Services } from './services.ts';

/** What main.ts leaves on the window for tools and tests. */
export interface Sky {
  app: App;
  lonLatToWorld(lon: number, lat: number): { x: number; z: number };
}
declare global {
  // eslint-disable-next-line no-var
  var __sky: Sky;
  // eslint-disable-next-line no-var
  var __skyError: string | undefined;
  // eslint-disable-next-line no-var
  var __log: Sample[];
}

export interface Sample {
  /** Seconds since the recording started. */
  t: number;
  x: number;
  y: number;
  z: number;
  speed: number;
  agl: number;
  heading: number;
  pitch: number;
  bank: number;
  target: number;
}

export interface Flown {
  page: Page;
  errors: string[];
  /** Stand in for the weather services. Silent unless told otherwise, so that the sky is the same in every test. */
  services: Services;
  /** Start the app and wait until the landscape is complete. */
  open(query?: string): Promise<void>;
  /** Start and take off from a place on the list. */
  takeOff(spot?: string, query?: string): Promise<void>;
  /** Record the flight state on every frame while something happens. */
  record(during: () => Promise<void>): Promise<Sample[]>;
  hold(keys: string[], seconds: number): Promise<Sample[]>;
  state(): Promise<Sample>;
}

export const test = base.extend<{ sky: Flown }>({
  sky: async ({ page }, use) => {
    const errors: string[] = [];
    const services = new Services();
    await services.listen(page);
    // the browser reports a refused draw call as a mere warning, but it leaves a hole in the landscape
    page.on('console', (m) => (m.type() === 'error' || /WebGL|GL_INVALID/.test(m.text())) && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    const snapshot = () => {
      const { flight: f } = globalThis.__sky.app;
      const s = f.state;
      return { t: performance.now() / 1000, x: s.x, y: s.y, z: s.z, speed: f.info.speed, agl: f.info.agl, heading: s.heading, pitch: s.pitch, bank: s.bank, target: s.target };
    };
    const open = async (query = '') => {
      // lighter settings than the default, so that two tests can share the GPU
      await page.goto(`./?quality=medium&${query}`);
      await page.waitForFunction(() => document.body.dataset.ready === '1' || globalThis.__skyError, null, { timeout: 45_000 });
      expect(await page.evaluate(() => globalThis.__skyError)).toBeUndefined();
    };
    const settled = () => page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on') && globalThis.__sky.app.mode !== 'menu', null, { timeout: 30_000 });
    const record = async (during: () => Promise<void>) => {
      await page.evaluate((src) => {
        const snap = new Function(`return (${src})()`) as () => Sample;
        const log: Sample[] = (globalThis.__log = []);
        const t0 = performance.now() / 1000;
        const tick = () => {
          if (globalThis.__log !== log) return;
          const s = snap();
          log.push({ ...s, t: s.t - t0 });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, snapshot.toString());
      await during();
      return page.evaluate(() => {
        const l = globalThis.__log;
        globalThis.__log = [];
        return l;
      });
    };
    await use({
      page,
      errors,
      services,
      open,
      record,
      takeOff: async (spot = 'samsun', query = '') => {
        await open(`spot=${spot}&${query}`);
        await page.getByRole('button', { name: /^(Uçuşa başla|Start flying)$/ }).click();
        await settled();
      },
      hold: (keys, seconds) => record(async () => {
        for (const k of keys) await page.keyboard.down(k);
        await page.waitForTimeout(seconds * 1000);
        for (const k of keys) await page.keyboard.up(k);
      }),
      state: () => page.evaluate(snapshot),
    });
    expect(errors, 'nothing may be reported as an error while flying').toEqual([]);
  },
});
export { expect };

export const turn = (a: number, b: number) => {
  const d = b - a;
  return d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
};
export const last = <T>(a: T[]): T => a[a.length - 1];
