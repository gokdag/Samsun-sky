"""
The landing of 19 May 1919 on the Tobacco Pier: who stands where. Mustafa Kemal Pasha walks ahead of his eighteen companions, whose number and offices are known
(docs/DATA_SOURCES.md). Their arrangement, poses and faces are our own: no likeness is meant except his. The group of figures on the real pier is a work of our time
and is not copied.
"""
import json
import math

# where he sets his foot, metres from the middle of the pier towards the shore
START = 4.6
# body, head (none: his own head, which has its own files), metres ahead of him and to his left, degrees turned to the left, size
# (equal heads stand more than 4.6 m apart)
PEOPLE = [
    ('pasha', None, 0.0, 0.0, 0, 1.0),
    ('aide', 'h1', -1.40, 1.05, -5, 1.0),
    ('staff', 'h2', -1.70, -1.20, 6, 1.01),
    ('staff', 'h4', -3.05, 0.10, 2, 1.03),
    ('doctor', 'h6', -3.35, -1.75, 7, 0.98),
    ('aide', 'h5', -3.10, 2.00, -6, 1.0),
    ('staff', 'h7', -4.65, -0.65, -3, 0.97),
    ('doctor', 'h3', -4.80, 0.95, 3, 1.0),
    ('coat', 'h2', -4.40, 3.20, -28, 1.0),
    ('staff', 'h1', -5.15, -2.40, 9, 0.99),
    ('clerk', 'h8', -6.20, 0.10, 2, 0.97),
    ('clerk', 'h9', -6.45, 1.45, -4, 1.0),
    ('aide', 'h2', -6.35, -1.40, 5, 1.02),
    ('coat', 'h4', -6.80, -3.20, 32, 1.0),
    ('staff', 'h5', -7.75, -0.55, -2, 1.02),
    ('rest', 'h1', -7.60, 2.90, -22, 1.0),
    ('staff', 'h6', -8.05, 0.95, 4, 1.0),
    ('coat', 'h3', -9.30, -1.85, 14, 0.98),
    ('rest', 'h7', -9.50, 0.60, -8, 0.99),
]
BODIES = ['staff', 'coat', 'aide', 'rest', 'doctor', 'clerk']                 # of his companions
HEADS = [f'h{i}' for i in range(1, 10)]


def neck(parts, body):
    """Where the head sits on a body that walks or leans: metres ahead, to the left, up, and degrees turned to the left."""
    d = json.loads((parts / f'{body}.json').read_text())
    return (*d.get('head', (0, 0, 0)), d.get('yaw', 0))


def bodies():
    """For asset.build: where his companions stand; each figure is one body."""
    return [dict(who=(BODIES.index(b),), at=(x, y, 0), turn=t, scale=s) for b, h, x, y, t, s in PEOPLE if h]


def heads(parts):
    """The head follows its body: carried along by its turn and size."""
    out = []
    for b, h, x, y, t, s in PEOPLE:
        if h:
            dx, dy, dz, yaw = neck(parts, b)
            c, n = math.cos(math.radians(t)), math.sin(math.radians(t))
            out.append(dict(who=(HEADS.index(h),), at=(x + s * (c * dx - n * dy), y + s * (n * dx + c * dy), s * dz), turn=t + yaw, scale=s))
    return out


# his head comes from the files of the figure on the ship; metres to the right, up and back that it is moved for the stride (the frame of the app)
HIS = [0, -0.031, 0]
