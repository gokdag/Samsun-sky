import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

/** The three services the live weather comes from. No test may depend on them, nor bother them. */
export const HOSTS = ['api.open-meteo.com', 'api.met.no', 'view.eumetsat.int'] as const;
const file = (name: string) => readFileSync(new URL(`../fixtures/weather/${name}`, import.meta.url));
const pad = (v: number) => String(v).padStart(2, '0');

/** Takes the place of the services. */
export class Services {
  /** Hosts asked, in the order of the requests. */
  readonly asked: string[] = [];
  /** silent: they answer, but with nothing. recorded: 16 December 2026, 12:00 UTC, as if it was now. */
  mode: 'silent' | 'recorded' = 'silent';

  async listen(page: Page): Promise<void> {
    await page.route((url) => (HOSTS as readonly string[]).includes(url.hostname), (route) => {
      const url = route.request().url();
      this.asked.push(new URL(url).hostname);
      const [type, body] = this.mode === 'silent' ? ['text/plain', ''] : this.answer(url);
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': type }, body });
    });
  }

  private answer(url: string): [string, string | Buffer] {
    const now = Date.now();
    const quarter = (ago: number) => new Date(Math.floor((now - ago * 60_000) / 9e5) * 9e5).toISOString();
    if (url.includes('open-meteo')) return ['application/json', file('model.json').toString().replaceAll('2026-12-16T12:00', quarter(0).slice(0, 16))];
    if (url.includes('met.no')) {
      const stamp = (ago: number) => {
        const d = new Date(now - ago * 60_000);
        return `${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}Z`;
      };
      return ['text/plain', file('airports.txt').toString().replaceAll('161050Z', stamp(70)).replaceAll('161150Z', stamp(10))];
    }
    if (url.includes('GetCapabilities')) return ['text/xml', file('layer.xml').toString().replaceAll('2026-12-23T08:45:00', quarter(30).slice(0, 19))];
    return ['image/png', file(url.includes(':clm') ? 'clm.png' : 'cth.png')];
  }
}
