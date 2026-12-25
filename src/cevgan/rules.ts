/**
 * Gök Çevganı: a game of our own. Five against five on brooms strike a wicker ball with long curved sticks, as
 * riders have done from horseback in çevgan for centuries. The goals are two kites tethered above the ends of the pitch.
 *
 * Everything here is in the frame of the pitch: x across (towards the east stand), y above the grass, z along
 * (towards the south end), metres and seconds. Headings are clockwise from the north end, like those of the flight model.
 */
export type Vec = { x: number; y: number; z: number };
export type Role = 'agci' | 'bek' | 'orta' | 'kanat';

/** Half width and half length of the grass (OpenStreetMap way 558363387). */
export const PITCH = { x: 33.7, z: 54.4 };
/** The kites: distance of their plane from the middle, height of their centre, half width and half height of the mouth. */
export const KITE = { z: 48, y: 13.5, w: 3.1, h: 2.7 };
/** Outline of the whole kite around the mouth: half width, height above and depth below its centre. */
export const SAIL = { w: 4.9, up: 4.1, down: 5.6 };
/** Room for the game: half width at the grass, heights, and how far beyond the front of the stands anybody flies (see hall.ts). */
export const ROOM = { x: 37, low: 2.6, high: 25, deep: 2 };

/** The ball, "Fındık": woven of hazel, with a glowing core that makes it light. */
export const BALL = {
  radius: 0.17,
  /** Drag per metre: a hard shot loses a quarter of its speed in 25 m. */
  drag: 0.0115,
  /** Weight that its core does not carry, m/s2. */
  weight: 2.4,
  /** A slow ball floats to this height, so that the game stays in the air. */
  rest: 11,
};

/** Seconds. */
export const HALF = 240;
export const TIMES = { kickoff: 4.2, launch: 2.6, goal: 10.5, pause: 22, end: 26 };
export const HALVES = 2;

export interface Skill {
  /** Highest speed, m/s. */
  speed: number;
  /** Turning and speeding up, 1 is average. */
  agile: number;
  /** Speed of the hardest shot, m/s. */
  power: number;
  /** 0..1, how close to the target. */
  aim: number;
}
export interface Person {
  /** Flying names of the players: birds of the Kızılırmak delta. */
  name: string;
  number: number;
  role: Role;
  /** -1 left wing, 1 right wing, 0 middle. */
  side: number;
  skill: Skill;
}
export interface Team {
  name: string;
  /** Three letters for the scoreboard. */
  short: string;
  people: Person[];
}

const s = (speed: number, agile: number, power: number, aim: number): Skill => ({ speed, agile, power, aim });
export const TEAMS: readonly [Team, Team] = [
  {
    name: 'Poyraz', short: 'POY', people: [
      { name: 'Balaban', number: 1, role: 'agci', side: 0, skill: s(15, 1.1, 30, 0.8) },
      { name: 'Karabatak', number: 4, role: 'bek', side: 0, skill: s(23.5, 0.98, 41, 0.74) },
      { name: 'Turna', number: 8, role: 'orta', side: 0, skill: s(24.5, 1.08, 38, 0.9) },
      { name: 'Sumru', number: 11, role: 'kanat', side: -1, skill: s(27, 1.2, 35, 0.84) },
      { name: 'Kılkuyruk', number: 7, role: 'kanat', side: 1, skill: s(26, 1.12, 39, 0.8) },
    ],
  },
  {
    name: 'Lodos', short: 'LOD', people: [
      { name: 'İshak', number: 1, role: 'agci', side: 0, skill: s(15, 1.12, 30, 0.8) },
      { name: 'Doğan', number: 5, role: 'bek', side: 0, skill: s(23, 0.96, 43, 0.72) },
      { name: 'Çakır', number: 10, role: 'orta', side: 0, skill: s(25, 1.08, 39, 0.88) },
      { name: 'Kerkenez', number: 9, role: 'kanat', side: -1, skill: s(26.4, 1.14, 37, 0.83) },
      { name: 'Toygar', number: 17, role: 'kanat', side: 1, skill: s(27.2, 1.18, 34, 0.82) },
    ],
  },
];
