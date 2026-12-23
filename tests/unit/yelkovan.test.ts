import { describe, expect, it } from 'vitest';
import { Meeting, type MeetingHost } from '../../src/app/Meeting.ts';
import { t } from '../../src/app/strings.ts';
import { Flight, wrap, type FlightInput } from '../../src/flight/Flight.ts';
import type { Figure } from '../../src/yelkovan/Figure.ts';
import { GREETING, random, REACH, TOGETHER, Yelkovan } from '../../src/yelkovan/Yelkovan.ts';
import { chase, flat, hills, idle, land, PEOPLE, type Chase } from './riders.ts';

const LANDS = [['flat', flat], ['hilly', hills]] as const;
const many = (person: Parameters<typeof chase>[0], ground: typeof flat, n = 24): Chase[] => Array.from({ length: n }, (_, i) => chase(person, i * 7 + 3, ground));
const middle = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

describe.each(LANDS)('a chase over %s land', (_name, ground) => {
  it('is lost by those who only push harder', () => {
    const caught = many(PEOPLE.pusher, ground).filter((c) => c.caught !== null);
    expect(caught.length).toBeLessThanOrEqual(2);
  });

  // riders, how many of 24 get there at least, and the seconds of dodging the middle one needs
  it.each([
    ['in about half a minute by slowing down for the turns and cutting inside', 'practised', 23, 18, 45],
    ['with the arrow keys', 'keyboard', 23, 25, 60],
    ['by someone who loses sight now and then', 'casual', 21, 25, 60],
    ['by a beginner who keeps at it, with more patience', 'beginner', 21, 50, 110],
  ] as const)('is won %s', (_how, who, least, from, to) => {
    const times = many(PEOPLE[who], ground).flatMap((c) => c.caught ?? []);
    expect(times.length).toBeGreaterThanOrEqual(least);
    expect(middle(times)).toBeGreaterThan(from);
    expect(middle(times)).toBeLessThan(to);
  });

  it('never leads Yelkovan into the ground', () => {
    for (const c of [...many(PEOPLE.practised, ground, 12), ...many(PEOPLE.pusher, ground, 12)]) {
      expect(c.contacts).toBe(0);
      expect(c.low).toBeGreaterThan(8);
    }
  });

  it.each([['a little', { throttle: 1 }], ['flat out', { boost: true, throttle: 1 }]])('is not missed by a rider who speeds up %s before being overtaken', (_how, input) => {
    const me = new Flight(land(ground));
    const y = new Yelkovan(land(ground), random(4));
    const signs: string[] = [];
    y.onSign = (s) => signs.push(s);
    me.place(0, ground(0, 0) + 700, 0, 1, 42);
    y.come(me.state);
    expect(y.behind).toBe(true);
    let time = 0;
    for (; y.behind && time < 60; time += 1 / 60) {
      me.update(1 / 60, { ...idle, ...input });
      y.update(1 / 60, me.state);
    }
    expect(time).toBeLessThan(40);
    expect(y.here).toBe(true);
    expect(signs).not.toContain('gone');
    const { x, z, heading } = me.state;
    expect((y.at.x - x) * Math.sin(heading) - (y.at.z - z) * Math.cos(heading)).toBeGreaterThan(0);
  });

  it('does not have to happen: ignored, Yelkovan flies on and is gone', () => {
    for (const c of many(null, ground, 6)) {
      expect(c.moods).toEqual(['pass', 'roam', 'leave', 'away']);
      expect(c.seconds).toBeLessThan(140);
    }
  });
});

describe('the greeting', () => {
  const START = { straight: {}, turning: { steer: 1 }, climbing: { climb: 1 }, diving: { climb: -1, steer: -0.5 }, hovering: { brake: true } } satisfies Record<string, Partial<FlightInput>>;
  /** Rider and Yelkovan side by side, Yelkovan at an offset in metres to the right, up and ahead. */
  const pair = (agl: number, speed: number, [right, up, ahead]: number[], ground = flat) => {
    const env = land(ground);
    const me = new Flight(env);
    const h = 0.7;
    const [x, z] = [400, -300];
    me.place(x, ground(x, z) + agl, z, h, speed);
    const y = new Yelkovan(env, random(5));
    y.come(me.state);
    y.mood = 'calm';
    y.flight.place(x + Math.cos(h) * right + Math.sin(h) * ahead, me.state.y + up, z + Math.sin(h) * right - Math.cos(h) * ahead, h, speed + 5);
    y.at = y.flight.state;
    y.update(1e-4, me.state);
    return { me, y };
  };

  it('is answered close by only, and only when flying together', () => {
    const { me, y } = pair(200, 50, [10, 2, 25]);
    expect(y.near).toBe(true);
    expect(pair(200, 50, [10, 2, REACH + 15]).y.greet(me.state)).toBe(false);
    const fast = pair(200, 50, [10, 2, 25]);
    fast.me.state.vx += TOGETHER + 10;
    fast.y.update(1e-4, fast.me.state);
    expect(fast.y.greet(fast.me.state)).toBe(false);
    expect(y.greet(me.state)).toBe(true);
    expect(y.greet(me.state)).toBe(false); // once is enough
  });

  const cases = Object.entries(START).flatMap(([name, input]) => [[10, 2, 25], [0, 0, -30], [-25, -8, 5], [0, 12, 0]].map((from) => ({ name, input, from })));
  it.each(cases)('keeps its distance and never jumps: rider $name, Yelkovan coming from $from', ({ input, from }) => {
    const { me, y } = pair(60, 45, from, hills);
    const dt = 1 / 60;
    expect(y.greet(me.state)).toBe(true);
    let last = { x: y.at.x - me.state.x, y: y.at.y - me.state.y, z: y.at.z - me.state.z };
    let heading = y.at.heading;
    for (let time = 0; y.mood === 'greet'; time += dt) {
      me.update(dt, { ...idle, ...input });
      const o = me.sample();
      y.update(dt, o);
      const now = { x: y.at.x - o.x, y: y.at.y - o.y, z: y.at.z - o.z };
      const gap = Math.hypot(now.x, now.y, now.z);
      expect(gap).toBeGreaterThan(4.4);
      expect(Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z)).toBeLessThan(95 * dt);
      expect(Math.abs(wrap(y.at.heading - heading))).toBeLessThan(0.6);
      expect(y.at.y - hills(y.at.x, y.at.z)).toBeGreaterThan(2.1);
      if (time > GREETING.bow + 0.3 && time < GREETING.over) {
        // in front of the rider, facing them
        const ahead = now.x * Math.sin(o.heading) - now.z * Math.cos(o.heading);
        expect(ahead).toBeGreaterThan(4);
        expect(gap).toBeLessThan(12);
        expect(Math.abs(wrap(Math.atan2(-now.x, now.z) - y.at.heading))).toBeLessThan(0.5);
      }
      last = now;
      heading = y.at.heading;
    }
    expect(y.mood).toBe('leave');
    expect(y.pose.bow).toBeLessThan(0.05);
  });

  it('ends with Yelkovan far away', () => {
    const { me, y } = pair(200, 45, [10, 2, 25]);
    y.greet(me.state);
    let seconds = 0;
    for (; y.here && seconds < 60; seconds += 1 / 60) {
      me.update(1 / 60, idle);
      y.update(1 / 60, me.state);
    }
    expect(seconds).toBeLessThan(35);
  });
});

describe('visits', () => {
  const meeting = ({ soon = false, met = 0, guestIn = 0 } = {}) => {
    const said: string[] = [];
    const heard: string[] = [];
    const env = land(flat);
    const me = new Flight(env);
    me.place(0, 200, 0, 0, 42);
    const settings = { guest: true, met, guestIn };
    const host = {
      engine: { position: { x: 0, y: 200, z: 0 }, broom: { waving: false, wave() { this.waving = true; } } }, env, settings, wind: { output: null },
      hud: { toast: (s: string) => heard.push(s), say: (_: string, s: string) => said.push(s) }, places: { nearest: () => ({ n: 'Çakallı' }) },
      set: (k: 'met', v: number) => (settings[k] = v),
    };
    const m = new Meeting(host as unknown as MeetingHost, soon);
    // no pictures in Node
    m.companion.prepare = async () => {};
    m.companion.update = () => {};
    m.companion.figure = {} as Figure;
    const pass = (seconds: number, flying = true, paused = false, dt = 1 / 10) => {
      for (let i = 0; i < seconds / dt; i++) {
        if (!paused) me.update(dt, idle);
        m.update(paused ? 0 : dt, flying, me.state, 0);
        if (m.yelkovan.here) return true;
      }
      return false;
    };
    return { m, me, settings, said, heard, pass, broom: host.engine.broom };
  };

  it('are rare: at least twenty minutes of flight pass before the first, an hour or two after that', () => {
    for (let i = 0; i < 6; i++) {
      const { m, pass } = meeting();
      expect(pass(1190)).toBe(false);
      expect(pass(1220)).toBe(true);
      m.interrupt();
      expect(m.yelkovan.here).toBe(false);
      expect(m.wait).toBeGreaterThanOrEqual(3600);
      expect(m.wait).toBeLessThanOrEqual(7200);
      expect(meeting({ met: 1 }).m.wait).toBeGreaterThanOrEqual(3600);
    }
  });

  it('come no sooner when the app is started again', () => {
    const { m, pass, settings } = meeting();
    const first = m.wait;
    pass(600);
    expect(settings.guestIn).toBeLessThan(first - 580);
    const next = meeting({ guestIn: settings.guestIn });
    expect(Math.abs(next.m.wait - m.wait)).toBeLessThan(11);
    m.wait = 1;
    expect(pass(5)).toBe(true);
    m.interrupt();
    expect(settings.guestIn).toBeGreaterThanOrEqual(3600); // also when the app is closed right after a visit
  });

  it('come at once when asked for, but only that one time', () => {
    const { m, pass } = meeting({ soon: true, guestIn: 5000 });
    expect(pass(6)).toBe(true);
    m.interrupt();
    expect(m.wait).toBeGreaterThanOrEqual(3600);
  });

  it('do not begin during a tour or a pause, or when switched off', () => {
    const { m, pass, settings } = meeting();
    m.wait = 1;
    expect(pass(30, false)).toBe(false);
    expect(pass(30, true, true)).toBe(false);
    settings.guest = false;
    expect(pass(30)).toBe(false);
    settings.guest = true;
    expect(pass(30)).toBe(true);
    settings.guest = false;
    m.update(0.1, true, m.yelkovan.at, 0);
    expect(m.yelkovan.here).toBe(false);
  });

  it('are announced when Yelkovan comes into view, not before', () => {
    const { m, me, heard, pass } = meeting({ soon: true });
    expect(pass(10)).toBe(true);
    expect(heard).toEqual([]);
    expect(m.mark).toBeNull();
    for (let i = 0; i < 60 * 15 && !heard.length; i++) {
      me.update(1 / 60, idle);
      m.update(1 / 60, true, me.state, 0);
    }
    expect(heard).toEqual([t('guestPassed')]);
    expect(m.mark!.gap).toBeLessThan(80);
  });

  it('answer a hand that went up a moment too early', () => {
    const { m, me, settings, pass, broom } = meeting({ soon: true });
    pass(10);
    const y = m.yelkovan;
    y.mood = 'calm';
    y.behind = false;
    const fly = (gap: number) => {
      y.flight.place(me.state.x, me.state.y, me.state.z - gap, 0, 42);
      m.update(1 / 60, true, me.state, 0);
    };
    fly(REACH + 25);
    m.greet(me.state);
    fly(REACH + 10);
    expect(settings.met).toBe(0);
    fly(REACH - 10);
    expect(settings.met).toBe(1);
    expect(y.mood).toBe('greet');
    fly(10);
    expect(settings.met).toBe(1);
    // with the hand back on the broom nearness alone is no greeting
    broom.waving = false;
    y.mood = 'calm';
    fly(REACH - 10);
    expect(y.near).toBe(true);
    expect(settings.met).toBe(1);
  });

  it('are remembered, with other words each time and the name of the place', () => {
    const { m, me, settings, said, pass, broom } = meeting({ soon: true });
    for (let visit = 1; visit <= 4; visit++) {
      m.wait = 0;
      broom.waving = false;
      expect(pass(5)).toBe(true);
      const y = m.yelkovan;
      y.mood = 'calm';
      y.behind = false;
      y.flight.place(me.state.x + 12, me.state.y, me.state.z - 20, 0, 42);
      m.update(1 / 60, true, me.state, 0);
      expect(m.mark?.near).toBe(true);
      m.greet(me.state);
      for (let i = 0; i < 60 * 3; i++) {
        me.update(1 / 60, idle);
        m.update(1 / 60, true, me.state, 0);
      }
      expect(settings.met).toBe(visit);
      m.interrupt();
    }
    expect(said).toHaveLength(4);
    expect(new Set(said).size).toBe(4);
    expect(said[0]).toBe(t('guestLines')[0]);
    expect(said.some((s) => s.includes('Çakallı'))).toBe(true);
    expect(said.some((s) => s.includes('{'))).toBe(false);
  });
});
