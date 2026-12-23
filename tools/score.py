"""Music and wind for the demo film, composed and synthesised here. No samples, no quoted melody, no licence to clear.

    .venv/bin/python tools/score.py [out.wav]        default data-cache/film/score.wav

The piece is in 7/8 (2+2+3), the pulse of the dances of the Black Sea coast. One bar lasts 1.48 s, so the cuts of
src/cinematic/film.ts fall on bars 3, 6, 8, 10, 12 4/7 and 14 4/7, and the title on bar 15. The wind follows the
speeds that tools/film.mjs logs while it renders the shots. Needs only numpy and scipy (and ffmpeg to measure).
"""
import json, os, re, subprocess, sys
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, lfilter, resample_poly, sosfilt, sosfiltfilt

SR = 48000
BAR = 1.48
E = BAR / 7                                      # one eighth
SHOTS = [4.2, 4.4, 3.0, 3.2, 3.5, 3.0, 5.0]      # seconds, as in film.ts
CUTS = np.cumsum(SHOTS)[:-1] + 0.25              # middle of each half-second dissolve
TITLE = 15 * BAR
TOTAL = sum(SHOTS) + 0.5
N = int(round((TOTAL + 0.02) * SR))
rng = np.random.default_rng(1919)
T = np.arange(N) / SR

NAMES = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)


def hz(n):
    """'F#4' -> frequency, A4 = 440"""
    m = re.fullmatch(r"([A-G])([#b]?)(-?\d)", n)
    k = NAMES[m[1]] + {"#": 1, "b": -1, "": 0}[m[2]] + 12 * (int(m[3]) + 1)
    return 440.0 * 2 ** ((k - 69) / 12)


def at(bar, eighth=0.0):
    return (bar * 7 + eighth) * E


class Bus:
    """Stereo track with a constant-power pan per event."""

    def __init__(self):
        self.x = np.zeros((2, N))

    def add(self, t, y, gain=1.0, pan=0.0):
        i = int(round(t * SR))
        if i < 0:
            y, i = y[..., -i:], 0
        y = y[..., : N - i]
        if y.shape[-1] == 0:
            return
        a = (pan + 1) * np.pi / 4
        l, r = (y[0], y[1]) if y.ndim == 2 else (y, y)
        self.x[0, i : i + y.shape[-1]] += l * gain * np.cos(a) * np.sqrt(2)
        self.x[1, i : i + y.shape[-1]] += r * gain * np.sin(a) * np.sqrt(2)


def filt(x, kind, f, order=2):
    return sosfilt(butter(order, f, kind, fs=SR, output="sos"), x)


def saw_table(f, top, tilt=1.0, size=4096):
    """One period of a sawtooth with no harmonic above `top`, so it cannot alias."""
    p = np.arange(size) / size
    k = np.arange(1, max(2, int(min(top, SR * 0.45) / f)) + 1)
    return (np.sin(2 * np.pi * p[:, None] * k) / k**tilt).sum(1)


def osc(table, f, n, phase):
    """Reads a table at frequency f, which may change from sample to sample."""
    p = (np.cumsum(np.broadcast_to(f, n)) / SR + phase) % 1 * len(table)
    i = p.astype(int)
    a = p - i
    return table[i] * (1 - a) + table[(i + 1) % len(table)] * a


def envelope(n, attack, release, curve=1.0):
    e = np.ones(n)
    a, r = min(int(attack * SR), n), min(int(release * SR), n)
    e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    e[n - r :] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return e**curve


# --- the piece ---------------------------------------------------------------------------------------------------------
# start (bar, eighth), bass, chord
CHORDS = [
    (0, 0, "D2", "A2 D3 A3 E4"),
    (2, 0, "D2", "A2 D3 F3 A3 E4"),
    (3, 0, "D2", "A2 F3 A3 D4 E4"),
    (4, 0, "Bb1", "F2 D3 A3 D4 F4"),
    (5, 0, "C2", "G2 E3 G3 C4 D4"),
    (6, 0, "F2", "C3 F3 A3 C4 G4"),
    (7, 0, "E2", "C3 G3 C4 E4 G4"),
    (8, 0, "D2", "A2 F3 C4 E4 A4"),
    (9, 0, "B1", "G2 D3 B3 D4 A4"),
    (10, 0, "Bb1", "F2 D3 A3 D4 F4"),
    (11, 0, "A1", "F2 C3 A3 C4 F4"),
    (12, 0, "C2", "G2 E3 C4 E4 G4"),
    (12, 4, "G1", "G2 D3 Bb3 D4 F4"),
    (14, 0, "A1", "E2 A2 D4 E4 A4"),
    (14, 4, "A1", "E2 A2 C#4 E4 A4"),
    (15, 0, "D2", "A2 D3 F#3 A3 E4 A4 D5"),
]
# seven eighths of broken chord per bar; "-" rests
PLUCKS = {
    1: "D4 - A4 - E5 - -",
    2: "D4 - A4 - F5 - E5",
    3: "D4 A4 D5 A4 F5 E5 A4",
    4: "D4 Bb4 D5 Bb4 F5 D5 Bb4",
    5: "E4 G4 C5 G4 E5 D5 G4",
    6: "F4 C5 F5 C5 A5 G5 C5",
    7: "E4 C5 E5 C5 G5 E5 C5",
    8: "D4 A4 E5 A4 F5 E5 A4",
    9: "D4 B4 D5 B4 G5 D5 B4",
    10: "F4 Bb4 D5 Bb4 F5 D5 Bb4",
    11: "F4 C5 F5 C5 A5 F5 C5",
    12: "E4 C5 E5 C5 D5 G5 Bb4",
    13: "G4 D5 G5 D5 Bb5 A5 D5",
    14: "A4 D5 E5 D5 C#5 E5 A5",
    16: "F#5 - D5 - A4 - -",
    17: "D5 - - - - - -",
}
# bowed voice from bar 6: note, eighths. The second line moves below it, mostly in fourths, as a kemence plays on two strings.
TUNE = "A4 2 C5 2 D5 1 C5 1 A4 1|G4 2 A4 2 C5 3|D5 2 E5 2 F5 1.5 E5 .5 D5 1|B4 2 D5 2 E5 3|F5 2 D5 2 A5 3|A5 2 G5 1 F5 1 C5 3|E5 2 G5 2 A5 1 Bb5 2|A5 2 G5 2 D5 3|E5 2 D5 2 C#5 1 E5 1 A5 1|A5 4 F#5 3|E5 2 F#5 2 D5 9"
UNDER = "F4 2 A4 2 A4 1 A4 1 F4 1|E4 2 E4 2 G4 3|A4 2 A4 2 A4 1.5 A4 .5 A4 1|G4 2 G4 2 B4 3|D5 2 A4 2 D5 3|C5 2 C5 1 A4 1 A4 3|C5 2 C5 2 D5 1 D5 2|D5 2 Bb4 2 Bb4 3|A4 2 A4 2 A4 1 A4 1 C#5 1|F#5 4 D5 3|A4 2 A4 2 A4 9"


def pads(bus):
    ends = [at(*c[:2]) for c in CHORDS[1:]] + [TOTAL + 0.5]
    for (b, e, _, notes), end in zip(CHORDS, ends):
        t0 = at(b, e)
        last = b == 15
        n = int((end - t0 + (0.2 if last else 0.75)) * SR)
        env = envelope(n, 2.2 if b == 0 else 0.10 if last else 0.38, 0.5 if last else 0.8)
        for note in notes.split():
            f = hz(note)
            tab = saw_table(f, 5000, 1.25)
            y = np.zeros((2, n))
            for cents, pan in ((-7, -0.8), (-3, 0.5), (0, 0), (4, -0.4), (8, 0.8)):
                v = osc(tab, f * 2 ** (cents / 1200), n, rng.random())
                y[0] += v * np.sqrt((1 - pan) / 2)
                y[1] += v * np.sqrt((1 + pan) / 2)
            bus.add(t0, y * env, 0.021 * (200 / max(f, 200)) ** 0.35)
    # opens up with the film: dark over the sea, bright at the title
    dark, bright = filt(bus.x, "low", 650), filt(bus.x, "low", 3200)
    k = np.interp(T, [0, 4.4, 14.8, 21.4, TITLE, TITLE + 0.4, TOTAL], [0.05, 0.3, 0.35, 0.6, 0.95, 0.85, 0.4])
    swell = np.interp(T, [0, 3.0, 4.4, 5.0, 8.8, 11.8, 14.7, 15.4, 18.5, 21.5, TITLE, 24.0, TOTAL], [-13, -3.5, 0, -4.5, -3.5, -1, -0.5, -4, -2.5, 0.5, 3, 1, -3])
    bus.x = filt(dark * (1 - k) + bright * k, "high", 110) * 10 ** (swell / 20)


def bass(bus):
    ends = [at(*c[:2]) for c in CHORDS[1:]] + [TOTAL + 0.5]
    for (b, e, note, _), end in zip(CHORDS, ends):
        n = int((end - at(b, e) + 0.12) * SR)
        f, t = hz(note), np.arange(n) / SR
        y = 0.8 * np.sin(2 * np.pi * f * t) + 0.5 * np.sin(4 * np.pi * f * t) + 0.28 * np.sin(6 * np.pi * f * t) + 0.12 * np.sin(8 * np.pi * f * t)
        bus.add(at(b, e), y * envelope(n, 1.8 if b == 0 else 0.03, 0.12), {0: 0.030, 2: 0.042, 8: 0.050, 9: 0.050, 15: 0.092}.get(b, 0.068))


def strings(bus):
    """Short low bows on every eighth: the drive under the ride."""
    roots = {}
    for b, e, note, _ in CHORDS:
        roots[b * 7 + e] = note
    level = {3: 0.55, 4: 0.6, 5: 0.7, 6: 0.55, 7: 0.6, 8: 0.35, 9: 0.45, 10: 0.85, 11: 0.9, 12: 0.95, 13: 1.0, 14: 1.1}
    now = "D2"
    for k in range(15 * 7):
        now = roots.get(k, now)
        b, e = divmod(k, 7)
        if b not in level:
            continue
        f = hz(now) * (2 if hz(now) < 62 else 1) * (2 if e in (3, 6) else 1)
        n = int(0.34 * SR)
        t = np.arange(n) / SR
        tab = saw_table(f, 2600, 1.1)
        y = osc(tab, f, n, rng.random()) + 0.7 * osc(tab, f * 1.004, n, rng.random())
        y = filt(y, "low", 900) * np.minimum(t / 0.012, 1) * np.exp(-t / 0.10)
        bus.add(k * E + rng.normal(0, 0.003), y, 0.155 * level[b] * (1.0 if e in (0, 2, 4) else 0.55), 0.25 if e % 2 else -0.25)


def pluck(f, seconds, bright, pick=0.13):
    """Karplus-Strong string. A two-point average is the loss in the loop; the read position between two samples sets the pitch."""
    n = int(seconds * SR)
    d = SR / f - 0.5                             # the average itself delays by half a sample
    k = int(d)
    a = d - k
    burst = np.zeros(n)
    m = int(SR / f)
    burst[:m] = filt(rng.uniform(-1, 1, m), "low", bright)
    c = max(1, int(pick * m))
    burst[c:] -= 0.9 * burst[:-c]                # struck near the bridge
    g = 0.5 ** (1 / (f * 0.42 * (220 / f) ** 0.25))
    w = np.convolve([1 - a, a], [0.5, 0.5]) * g
    den = np.zeros(k + 3)
    den[0] = 1
    den[k : k + 3] -= w
    y = lfilter([1.0], den, burst)
    y *= envelope(n, 0.0005, 0.08)
    return y / (np.abs(y).max() + 1e-9)


def plucks(bus):
    """A long-necked lute with doubled strings: two strings a hair apart and one an octave up."""
    for b, line in PLUCKS.items():
        for e, note in enumerate(line.split()):
            if note == "-":
                continue
            f = hz(note)
            soft = b < 3 or b > 14
            v = (0.8 if soft else 1.0) * (1.0 if e in (0, 2, 4) else 0.62) * (0.7 if b in (8, 9) else 1.0)
            long = 2.4 if soft else 1.1
            y = pluck(f * 2 ** (-2 / 1200), long, 4200 * v + 900) + 0.8 * pluck(f * 2 ** (3 / 1200), long, 3800 * v + 900) + 0.22 * pluck(2 * f, long, 5200)
            bus.add(at(b, e) + rng.normal(0, 0.004), y, 0.135 * v, -0.45 + 0.13 * e)
    for i, note in enumerate("D4 A4 D5 F#5 A5 D6".split()):    # strummed at the title
        f = hz(note)
        bus.add(TITLE + 0.028 * i, pluck(f * 0.999, 3.6, 5200) + 0.8 * pluck(f * 1.0015, 3.6, 4800), 0.13, -0.5 + 0.2 * i)
    bus.x = filt(filt(bus.x, "high", 160), "low", 7500)


def body(x):
    """Resonances of a small wooden box."""
    y = 0.35 * x
    for f, q, g in ((430, 5, 0.9), (980, 4, 1.0), (1750, 5, 0.55), (2900, 4, 0.35)):
        y = y + g * filt(x, "band", [f * (1 - 0.5 / q), f * (1 + 0.5 / q)], 1)
    return y


def bowed(line, start, gain, pan, bus, grace):
    notes = []
    b = start
    for bar in line.split("|"):
        w, e = bar.split(), 0.0
        for note, length in zip(w[::2], w[1::2]):
            notes.append((at(b, e), float(length) * E, hz(note)))
            e += float(length)
        b += 1
    t0 = notes[0][0]
    n = min(int((notes[-1][0] + notes[-1][1] - t0 + 0.4) * SR), N - int(t0 * SR))
    f = np.zeros(n)
    amp = np.zeros(n)
    t = np.arange(n) / SR
    for i, (s, d, h) in enumerate(notes):
        a, z = int((s - t0) * SR), min(int((s + d - t0) * SR), n)
        if i == len(notes) - 1:
            z = n
        m = z - a
        u = np.arange(m) / SR
        prev = notes[i - 1][2] if i else h * 0.97
        g = np.full(m, h)
        slide = 0.045
        g *= (prev / h) ** np.exp(-((u / slide) ** 1.5) * 3)
        if grace and d > 1.9 * E and i % 3 == 1:       # a quick upper neighbour before long notes
            q = (u > 0.05) & (u < 0.115)
            g[q] *= 2 ** (2 / 12)
        vib = np.clip((u - 0.16) / 0.25, 0, 1) * 0.0062
        g *= 1 + vib * np.sin(2 * np.pi * (5.4 + 0.3 * np.sin(1.3 * u)) * u)
        f[a:z] = g
        swell = 0.72 + 0.28 * np.sin(np.pi * np.clip(u / max(m / SR, 1e-3), 0, 1)) ** 0.7
        dip = 1 - 0.42 * np.exp(-u / 0.022)             # the bow turns
        amp[a:z] = swell * dip
    f = np.convolve(np.pad(f, 120, mode="edge"), np.hanning(241) / np.hanning(241).sum(), "valid")[:n]
    amp = np.convolve(np.pad(amp, 240, mode="edge"), np.hanning(481) / np.hanning(481).sum(), "valid")[:n]
    amp *= np.clip(t / 0.12, 0, 1) * np.clip((t[-1] - t) / 1.6, 0, 1) ** 1.3
    low = saw_table(300, 9000, 1.05)
    y = osc(low, f, n, 0.1) + 0.45 * osc(low, f * 1.0018, n, 0.6)
    hiss = filt(rng.normal(0, 1, n), "band", [1800, 5200]) * 0.10
    y = body(y * 0.5 + hiss) * amp
    y = filt(filt(y, "low", 5200), "high", 240)
    loud = np.interp(t + t0, [8.8, 11.8, 14.8, 18.5, TITLE, TITLE + 0.8, TOTAL], [0.75, 0.8, 0.95, 1.0, 1.15, 1.0, 0.7])
    bus.add(t0, y * loud, gain, pan)


def dum(strength):
    n = int(0.9 * SR)
    t = np.arange(n) / SR
    f = 52 + 62 * np.exp(-t / 0.028)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (0.17 + 0.10 * strength))
    y += 0.30 * filt(rng.normal(0, 1, n), "low", 900) * np.exp(-t / 0.016)
    y += 0.16 * np.sin(2 * np.pi * 176 * t) * np.exp(-t / 0.07)       # the skin
    return y * np.minimum(t / 0.0015, 1)


def tek():
    n = int(0.16 * SR)
    t = np.arange(n) / SR
    y = filt(rng.normal(0, 1, n), "band", [1500, 4600]) * np.exp(-t / 0.021)
    return y + 0.25 * np.sin(2 * np.pi * 410 * t) * np.exp(-t / 0.03)


def shake(accent):
    n = int(0.11 * SR)
    t = np.arange(n) / SR
    return filt(rng.normal(0, 1, n), "high", 5200) * np.minimum(t / 0.012, 1) * np.exp(-t / (0.030 if accent else 0.018))


def drums(bus):
    """A big two-headed drum: the stick on beats 1, 3 and 5, the switch in between."""
    for b in range(3, 15):
        full = b >= 10
        air = b in (8, 9)
        for e in range(7):
            t = at(b, e) + rng.normal(0, 0.0025)
            if e == 0:
                bus.add(t, dum(1.0), 0.36 if full else 0.22 if air else 0.29)
            elif e == 4 and not air:
                bus.add(t, dum(0.6), 0.29 if full else 0.21)
            elif e == 2 and full:
                bus.add(t, dum(0.3), 0.15)
            if e in (2, 5, 6) and not air:
                bus.add(t, tek(), (0.062 if full else 0.040) * (1 if e != 6 else 0.75), 0.3)
            bus.add(t, shake(e in (0, 2, 4)), (0.017 if full else 0.012) * (1 if e in (0, 2, 4) else 0.6), -0.4)
    for i in range(12):                              # roll into the title
        k = i / 11
        bus.add(at(14, 4 + i * 0.25), dum(0.2), 0.05 + 0.15 * k**1.5, 0.12 * (-1) ** i)
    bus.add(TITLE, dum(1.0), 0.62)
    n = int(2.6 * SR)
    t = np.arange(n) / SR
    bus.add(TITLE, np.sin(2 * np.pi * np.cumsum(36.7 + 14 * np.exp(-t / 0.09)) / SR) * np.exp(-t / 0.75) * np.minimum(t / 0.004, 1), 0.30)
    bus.add(0.0, dum(1.0) * 0.5, 0.20)


def bells(bus):
    for e, note, v in ((0, "D6", 1.0), (2, "A5", 0.6), (4, "F#6", 0.65), (7, "E6", 0.45), (9, "A6", 0.35), (11, "D6", 0.35)):
        n = int(3.4 * SR)
        t = np.arange(n) / SR
        f = hz(note)
        y = np.sin(2 * np.pi * f * t + 1.1 * np.exp(-t / 0.35) * np.sin(2 * np.pi * f * 3.007 * t)) * np.exp(-t / 0.95) * np.minimum(t / 0.003, 1)
        bus.add(TITLE + e * E, y, 0.062 * v, 0.5 * (-1) ** e)


def swells(bus):
    """Air drawn in before a cut and let go after it."""
    for t, rise, fall, g in [(CUTS[0], 0.9, 0.7, 0.8), (CUTS[1], 0.55, 0.5, 0.5), (CUTS[2], 0.45, 0.6, 0.4), (CUTS[3], 0.6, 0.6, 0.7), (CUTS[4], 0.45, 0.5, 0.45), (TITLE, 1.1, 1.6, 1.3)]:
        n, k = int((rise + fall) * SR), int(rise * SR)
        u = np.arange(n) / SR
        env = np.where(u < rise, (u / rise) ** 2.6, np.exp(-(u - rise) / (fall * 0.28)))
        y = np.stack([filt(rng.normal(0, 1, n), "band", [500, 5200], 1) for _ in range(2)])
        hi = np.stack([filt(rng.normal(0, 1, n), "high", 6000, 1) for _ in range(2)])
        bus.add(t - rise, (y + 0.4 * hi) * env, 0.085 * g)


def pink(n):
    f = np.fft.rfftfreq(n, 1 / SR)
    s = (rng.normal(size=len(f)) + 1j * rng.normal(size=len(f))) / np.sqrt(np.maximum(f, 18) / 18)
    y = np.fft.irfft(s, n)
    return y / y.std()


def wind(bus, folder):
    """Rushes past the ears with the logged speed (m/s) of rides; the aerial shots have only a breeze. Surf under the opening."""
    shots = ["sahil", "liman", "balik", "delta", "nebiyan", "canik", "gunbatimi"]
    ride = {"liman", "balik", "nebiyan"}
    speed = np.zeros(N)
    weight = np.zeros(N)
    t0 = 0.0
    for i, (name, d) in enumerate(zip(shots, SHOTS)):
        p = os.path.join(folder, f"{i}-{name}.json")
        v = np.array(json.load(open(p))["speeds"]) if os.path.exists(p) else np.full(int((d + 0.5) * 60), 80.0)
        v = v if name in ride else np.full(len(v), 40.0)
        w = np.interp(T, [t0, t0 + 0.5, t0 + d, t0 + d + 0.5], [0 if i else 1, 1, 1, 0], left=0, right=0)
        speed += w * np.interp(T, t0 + np.arange(len(v)) / 60, v)
        weight += w
        t0 += d
    s = speed / np.maximum(weight, 1e-6) / 112.0
    gust = 1 + 0.22 * sum(a * np.sin(2 * np.pi * f * T + p) for f, a, p in ((0.31, 0.6, 1.0), (0.83, 0.3, 2.2), (1.9, 0.2, 0.4), (4.3, 0.12, 5.0)))
    common = pink(N)
    for ch in range(2):
        x = 0.55 * common + 0.83 * pink(N)
        low, mid, high = filt(x, "band", [70, 320], 1), filt(x, "band", [320, 1100], 1), filt(x, "band", [1100, 4200], 1)
        bus.x[ch] += (low * 0.9 * s**1.2 + mid * 0.75 * s**1.7 + high * 0.42 * s**2.2) * gust * 0.082
    # waves breaking under the first seconds, gone as the camera climbs; a hush of water while skimming the lake
    height = np.interp(T, [0, 2.0, 4.4], [1.0, 0.55, 0.0]) + 0.30 * np.interp(T, [8.7, 9.2, 11.3, 11.8], [0, 1, 1, 0])
    for ch in range(2):
        surf = 0.45 + 0.55 * np.clip(np.sin(2 * np.pi * (T / 3.7 + 0.12 * ch) - 0.6), 0, 1) ** 1.5
        x = pink(N)
        bus.x[ch] += (filt(x, "band", [180, 900], 1) + 0.8 * filt(x, "band", [900, 4200], 1) * surf) * surf * height * 0.034


def room(x, seconds=2.9):
    """A large hall: decaying noise, the top dying sooner than the bottom."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.zeros_like(x)
    for ch in range(2):
        w = rng.normal(0, 1, n)
        ir = filt(w, "low", 500) * np.exp(-6.9 * t / 2.9) + filt(w, "band", [500, 3000]) * np.exp(-6.9 * t / 2.2) + 0.7 * filt(w, "high", 3000) * np.exp(-6.9 * t / 1.0)
        ir *= np.minimum(t / 0.012, 1)
        ir = np.concatenate([np.zeros(int(0.022 * SR)), ir])
        ir /= np.sqrt((ir**2).sum())
        dry = 0.8 * x[ch] + 0.2 * x[1 - ch]
        out[ch] = fftconvolve(dry, ir)[:N]
    return filt(out, "high", 170)


def limiter(x, ceiling):
    """Looks 4 ms ahead on the 4x oversampled signal, so peaks between samples stay below the ceiling too."""
    over = np.abs(resample_poly(x, 4, 1, axis=1)).max(0)[: 4 * N].reshape(N, 4).max(1)
    need = np.minimum(1.0, ceiling / np.maximum(over, 1e-9))
    look = int(0.004 * SR)
    from scipy.ndimage import minimum_filter1d
    g = minimum_filter1d(need, 2 * look + 1)
    a = np.exp(-1 / (0.12 * SR))
    held = np.empty(N)
    v = 1.0
    for i, w in enumerate(g):                        # falls at once, recovers slowly
        v = w if w < v else 1 - (1 - v) * a if 1 - (1 - v) * a < w else w
        held[i] = v
    win = np.hanning(2 * look + 1)
    g = np.minimum(np.convolve(np.pad(held, look, mode="edge"), win / win.sum(), "valid"), 1)
    return x * g, float(20 * np.log10(g.min()))


def loudness(path):
    s = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True).stderr
    s = s[s.rindex("Summary"):]
    return tuple(float(re.search(p, s)[1]) for p in (r"I:\s+(-?[\d.]+) LUFS", r"LRA:\s+(-?[\d.]+) LU", r"Peak:\s+(-?[\d.]+) dBFS"))


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else "data-cache/film/score.wav"
    folder = os.path.dirname(os.path.abspath(out))
    b = {k: Bus() for k in "pads bass strings plucks lead drums bells swells wind".split()}
    pads(b["pads"]); bass(b["bass"]); strings(b["strings"]); plucks(b["plucks"]); drums(b["drums"]); bells(b["bells"]); swells(b["swells"])
    bowed(TUNE, 6, 0.148, 0.08, b["lead"], True)
    bowed(UNDER, 6, 0.070, -0.18, b["lead"], False)
    wind(b["wind"], folder)
    send = dict(pads=0.30, bass=0.0, strings=0.16, plucks=0.26, lead=0.34, drums=0.10, bells=0.6, swells=0.25, wind=0.0)
    dry = sum(x.x for x in b.values())
    mix = dry + room(sum(b[k].x * g for k, g in send.items() if g))
    mix = filt(mix, "high", 28)
    # gentle glue: 2:1 above the threshold on a slow envelope
    level = np.sqrt(np.maximum(sosfiltfilt(butter(1, 3.0, "low", fs=SR, output="sos"), (mix**2).mean(0)), 1e-10))
    thr = 10 ** (-13 / 20)
    mix *= np.where(level > thr, (level / thr) ** -0.33, 1.0)
    mix *= np.interp(T, [0, 0.25, TOTAL - 1.1, TOTAL - 0.05], [0, 1, 1, 0])
    # to -16 LUFS with true peaks below -1.5 dB
    gain = 1.0
    for _ in range(3):
        y, squeezed = limiter(mix * gain, 10 ** (-1.7 / 20))
        wavfile.write(out, SR, (y.T * 2147483000).astype(np.int32))
        lufs, lra, peak = loudness(out)
        if abs(lufs + 16) < 0.1:
            break
        gain *= 10 ** ((-16 - lufs) / 20)
    parts = {k: round(float(20 * np.log10(np.sqrt((v.x**2).mean()) * gain + 1e-9)), 1) for k, v in b.items()}
    print(f"{out}: {N / SR:.2f} s, {lufs} LUFS, range {lra} LU, true peak {peak} dB, limiter at most {squeezed:.1f} dB, rms of the parts in dB {parts}")
    if os.environ.get("STEMS"):
        for k, v in b.items():
            wavfile.write(os.path.join(os.environ["STEMS"], f"{k}.wav"), SR, (v.x.T * gain).astype("f4"))


if __name__ == "__main__":
    main()
