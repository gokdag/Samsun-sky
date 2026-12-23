import { describe, expect, it } from 'vitest';
import { fold, inside, Places, type PlaceData } from '../../src/app/Places.ts';

const data = {
  places: [
    { n: 'Samsun', k: 'place', x: 0, z: 0, y: 4, r: 0 },
    { n: 'Şahinkaya', k: 'place', x: 9000, z: 200, y: 300, r: 4 },
    { n: 'İlyasköy', k: 'place', x: 2500, z: -900, y: 60, r: 4 },
    { n: 'Kocadağ', k: 'peak', x: -8000, z: 3000, y: 1269, r: 1, ele: 1270 },
    { n: 'Yukarı Samsunlu', k: 'place', x: 40000, z: 0, y: 500, r: 5 },
  ],
  rivers: [{ n: 'Kızılırmak', l: [0, 0, 10, 10, 20, 20], w: 1 }],
  districts: [{ n: 'Bafra', r: [[-100, -100, 100, -100, 100, 100, -100, 100]] }],
  province: [],
  map: {},
} as unknown as PlaceData;
const p = new Places(data);

describe('place names', () => {
  it('ignores Turkish diacritics and dotted capitals', () => {
    expect(fold('ŞAHİNKAYA')).toBe(fold('sahinkaya'));
    expect(fold('Iğdır')).toBe('igdir');
    expect(p.search('sahin')[0].n).toBe('Şahinkaya');
    expect(p.search('ILYAS')[0].n).toBe('İlyasköy');
  });
  it('ranks an exact match above a partial one, and finds rivers', () => {
    expect(p.search('samsun').map((q) => q.n)).toEqual(['Samsun', 'Yukarı Samsunlu']);
    expect(p.search('kizilirmak')[0]).toMatchObject({ n: 'Kızılırmak', k: 'river' });
    expect(p.search('')).toEqual([]);
    expect(p.search('zzz')).toEqual([]);
  });
  it('finds the nearest place, letting big towns count from further away', () => {
    expect(p.nearest(1500, -500)!.n).toBe('Samsun');
    expect(p.nearest(8800, 0)!.n).toBe('Şahinkaya');
    expect(p.nearest(1e6, 1e6)).toBeNull();
  });
  it('knows the district', () => {
    expect(p.district(0, 0)).toBe('Bafra');
    expect(p.district(500, 0)).toBeNull();
    expect(inside([0, 0, 10, 0, 10, 10, 0, 10], 5, 5)).toBe(true);
  });
});
