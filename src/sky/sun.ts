/** Solar position (NOAA algorithm, ~0.01° accuracy) in the local east-north-up frame. */
const D = Math.PI / 180;

export interface SunPosition {
  azimuth: number; // radians, clockwise from true north
  elevation: number; // radians, refraction included
}

export function sunPosition(date: Date, lat: number, lon: number): SunPosition {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const L0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const M = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const C = Math.sin(M * D) * (1.914602 - t * (0.004817 + 0.000014 * t)) + Math.sin(2 * M * D) * (0.019993 - 0.000101 * t) + Math.sin(3 * M * D) * 0.000289;
  const om = 125.04 - 1934.136 * t;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(om * D);
  const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * D);
  const decl = Math.asin(Math.sin(eps * D) * Math.sin(lambda * D));
  const y = Math.tan((eps * D) / 2) ** 2;
  const eot = 4 * (1 / D) * (y * Math.sin(2 * L0 * D) - 2 * e * Math.sin(M * D) + 4 * e * y * Math.sin(M * D) * Math.cos(2 * L0 * D) - 0.5 * y * y * Math.sin(4 * L0 * D) - 1.25 * e * e * Math.sin(2 * M * D));
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60;
  const tst = (((minutes + eot + 4 * lon) % 1440) + 1440) % 1440;
  const ha = (tst / 4 - 180) * D;
  const la = lat * D;
  const cosZ = Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(ha);
  const zen = Math.acos(Math.min(1, Math.max(-1, cosZ)));
  let el = Math.PI / 2 - zen;
  const deg = el / D;
  if (deg > -0.575 && deg < 85) {
    const te = Math.tan(Math.max(el, 0.0001));
    const r = deg > 5 ? 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5 : 1735 + deg * (-518.2 + deg * (103.4 + deg * (-12.79 + deg * 0.711)));
    el += (r / 3600) * D;
  }
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(decl) * Math.cos(la)) + Math.PI;
  return { azimuth: az, elevation: el };
}
