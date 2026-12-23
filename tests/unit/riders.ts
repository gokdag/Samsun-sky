import { Flight, wrap, type FlightEnv, type FlightInput } from '../../src/flight/Flight.ts';
import { random, Yelkovan, type Mood } from '../../src/yelkovan/Yelkovan.ts';

export const idle: FlightInput = { steer: 0, climb: 0, throttle: 0, boost: false, brake: false, aim: null };
export const land = (ground: FlightEnv['ground']): FlightEnv => ({ ground, canopy: () => 0, boxes: () => {}, bounds: { x0: -1e6, z0: -1e6, x1: 1e6, z1: 1e6 } });
export const flat: FlightEnv['ground'] = () => 0;
export const hills: FlightEnv['ground'] = (x, z) => Math.max(0, 260 + 240 * Math.sin(x / 900) * Math.cos(z / 1100) + 90 * Math.sin(x / 310 + z / 420));

/** A person with a mouse: sees with a delay, moves the view at a limited rate and never quite steadily. */
export interface Person {
  /** Seconds between seeing and doing. */
  delay: number;
  /** Fastest turn of the view in radians per second, and how much the hand trembles. */
  hand: number;
  tremble: number;
  /** Seconds ahead of Yelkovan to aim for, given the distance and the own speed. */
  lead(d: number, v: number): number;
  /** Hold Shift? off: angle between the nose and Yelkovan. */
  boost(off: number, d: number): boolean;
  /** Loses sight of Yelkovan for two seconds now and then. */
  distracted: boolean;
  /** Flies with the keyboard: full left, full right or nothing. */
  keys?: boolean;
}

export const PEOPLE = {
  /** Holds Shift all the time and points straight at Yelkovan. */
  pusher: { delay: 0.4, hand: 1.4, tremble: 0.05, lead: () => 0, boost: () => true, distracted: false },
  /** Lets go of Shift in turns, aims a little ahead, loses sight now and then. */
  casual: { delay: 0.4, hand: 1.6, tremble: 0.05, lead: () => 0.3, boost: (off, d) => off < 0.8 && d > 45, distracted: true },
  /** New to the broom: sees late, steers slowly, overshoots, boosts whenever Yelkovan gets smaller. */
  beginner: { delay: 0.6, hand: 0.8, tremble: 0.14, lead: () => 0, boost: (off, d) => d > 130 && off < 1.2, distracted: true },
  /** Arrow keys instead of a mouse, pressed late and held too long. */
  keyboard: { delay: 0.35, hand: 0, tremble: 0, lead: () => 0.35, boost: (off, d) => off < 0.5 && d > 60, distracted: false, keys: true },
  /** Cuts the corners. */
  practised: { delay: 0.32, hand: 1.9, tremble: 0.035, lead: (d, v) => 0.6 * Math.min(0.9, d / Math.max(60, v)) + 0.16, boost: (off, d) => off < 0.6 && d > 35, distracted: false },
} satisfies Record<string, Person>;

export interface Chase {
  /** Seconds from the first dodge until a greeting would be answered; null if it never came to that. */
  caught: number | null;
  /** Lowest height above ground, and contacts with it. */
  low: number;
  contacts: number;
  moods: Mood[];
  seconds: number;
}

/** One visit from the arrival until a greeting is possible or Yelkovan is gone. */
export function chase(person: Person | null, seed: number, ground: FlightEnv['ground'], limit = 260): Chase {
  const env = land(ground);
  const me = new Flight(env);
  const y = new Yelkovan(env, random(seed + 999));
  me.place(0, ground(0, 0) + 220, 0, random(seed)() * 6, 42);
  y.come(me.state);
  const seen: { t: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }[] = [];
  const out: Chase = { caught: null, low: Infinity, contacts: 0, moods: [], seconds: 0 };
  let [heading, pitch, first] = [me.state.heading, 0, -1];
  const held = { steer: 0, climb: 0 };
  const dt = 1 / 60;
  const toward = (from: number, to: number, most: number) => from + Math.max(-most, Math.min(most, to - from));
  for (let t = 0; t < limit && y.here; t += dt) {
    const s = me.state;
    const input = { ...idle };
    const { x, y: h, z, vx, vy, vz } = y.at;
    seen.push({ t, x, y: h, z, vx, vy, vz });
    if (person && !y.behind && y.mood !== 'pass') {
      while (seen.length > 2 && seen[1].t < t - person.delay) seen.shift();
      const q = seen[0];
      const d = Math.hypot(q.x - s.x, q.y - s.y, q.z - s.z);
      const lead = person.lead(d, Math.hypot(s.vx, s.vy, s.vz));
      const [px, py, pz] = [q.x + q.vx * lead - s.x, q.y + q.vy * lead - s.y, q.z + q.vz * lead - s.z];
      const off = Math.abs(wrap(Math.atan2(q.x - s.x, -(q.z - s.z)) - s.heading));
      input.boost = person.boost(off, d);
      if (person.keys) {
        const [a, b] = [wrap(Math.atan2(px, -pz) - s.heading), Math.atan2(py, Math.hypot(px, pz)) - s.pitch];
        const ramp = 1 - Math.exp(-dt * 7); // as in Controls.update
        held.steer += ((Math.abs(a) > 0.1 ? Math.sign(a) : 0) - held.steer) * ramp;
        held.climb += ((Math.abs(b) > 0.09 ? Math.sign(b) : 0) - held.climb) * ramp;
        Object.assign(input, held);
      } else {
        const rate = person.distracted && t % 11 > 9 ? 0 : person.hand * dt;
        const wish = Math.atan2(px, -pz) + person.tremble * Math.sin(t * 1.7 + seed);
        heading = wrap(heading + toward(0, wrap(wish - heading), rate));
        heading = wrap(s.heading + toward(0, wrap(heading - s.heading), 1.35)); // the same limits as Controls.update
        pitch = Math.max(-1.25, Math.min(1.05, toward(pitch, Math.atan2(py, Math.hypot(px, pz)) + person.tremble * Math.sin(t * 2.3 + seed * 2), rate)));
        input.aim = { heading, pitch };
      }
    }
    me.update(dt, input);
    y.update(dt, me.state);
    out.seconds = t;
    if (y.mood !== out.moods.at(-1)) out.moods.push(y.mood);
    if (first < 0 && y.mood === 'play') first = t;
    if (!y.here) break;
    out.low = Math.min(out.low, y.at.y - ground(y.at.x, y.at.z));
    out.contacts = y.flight.info.contacts;
    if (person && y.near) {
      out.caught = t - first;
      break;
    }
  }
  return out;
}
