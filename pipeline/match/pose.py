"""
The riding pose everything is modelled in: seated in a small saddle on the broom, feet in stirrups, left hand on the
shaft, the stick in the right. The seat is the origin; the game bends the same skeleton from here (src/cevgan/pose.ts).
"""
import numpy as np

import body
from body import NAMES, PARENT, between, turn

B = {n: i for i, n in enumerate(NAMES)}
X, Y, Z = np.eye(3)
SADDLE = 0.045  # height of the seat above the middle of the shaft
SHAFT = 0.021   # radius of the shaft
GRIP = np.array([-0.0, 0.0, -0.56])  # where the left hand holds the shaft
# A closed fist in the axes of the rest pose, measured on the neutral right hand (props.glove): from the wrist to the
# middle of what it holds, and the line through it from the little finger to the index.
HOLE, LINE = np.array([0.0160, -0.0660, -0.0630]), np.array([-0.4110, 0.4060, -0.8160])
STICK = np.array([0.30, 0.80, -0.52])  # where the stick points while its rider waits
unit = lambda a: np.asarray(a, float) / np.linalg.norm(a)


def two(a, c, l1, l2, hint):
    """Middle joint of a limb from a to c with bones l1 and l2, bent towards hint."""
    d = c - a
    l = min(np.linalg.norm(d), (l1 + l2) * 0.999)
    d = unit(d)
    x = (l1 * l1 - l2 * l2 + l * l) / (2 * l)
    side = unit(hint - d * (hint @ d))
    return a + d * x + side * np.sqrt(max(0, l1 * l1 - x * x)), a + d * l


def frame(y, x):
    """Rotation whose second column is y and whose first is as near to x as it gets."""
    y = unit(y)
    x = unit(np.asarray(x, float) - y * (np.asarray(x, float) @ y))
    return np.stack([x, y, np.cross(x, y)], 1)


def crotch(rest):
    """Height of the lowest point between the legs."""
    m = (np.abs(rest[:, 0]) < 0.012) & (np.abs(rest[:, 2]) < 0.09) & (rest[:, 1] > -0.15)
    return rest[m, 1].min()


def ride(v):
    """Rotation of every bone from the rest pose and where its head goes, then the same for the finger bones."""
    rest = body.game(v)[:body.BODY]
    h, fingers = body.skeleton(v)
    R, P = np.zeros((len(NAMES), 3, 3)), np.zeros((len(NAMES), 3))
    P[0] = [0, SADDLE + (h[0][1] - crotch(rest)) * 0.93, 0.05]
    lean = dict(pelvis=-20, waist=-30, back=-40, chest=-47, neck=-30, head=-6)
    for n, a in lean.items():
        R[B[n]] = turn(X, np.radians(a))
    for s in 'rl':
        R[B['collar_' + s]] = R[B['chest']]
    for i, n in enumerate(NAMES):
        if i and (n in lean or n.startswith('collar') or n.startswith('thigh')):
            P[i] = P[PARENT[i]] + R[PARENT[i]] @ (h[i] - h[PARENT[i]])
    for s, side in (('r', 1), ('l', -1)):
        a, b, c = (B[n + s] for n in ('arm_', 'fore_', 'hand_'))
        P[a] = P[PARENT[a]] + R[PARENT[a]] @ (h[a] - h[PARENT[a]])
        l1, l2 = np.linalg.norm(h[b] - h[a]), np.linalg.norm(h[c] - h[b])
        flip = np.array([side, 1, 1])
        hole, line = HOLE * flip, LINE * flip
        if s == 'l':
            R[c] = frame([0, 0, -1], [0.42, -0.90, -0.1]) @ frame(line, hole).T
            wrist = GRIP - R[c] @ hole
            hint = np.array([-0.8, -0.35, 0.35])
        else:
            R[c] = frame(STICK, [-0.35, -0.35, -0.87]) @ frame(line, hole).T
            wrist = np.array([0.40, P[a][1] - 0.20 * (l1 + l2) / 0.52, P[a][2] - 0.27 * (l1 + l2) / 0.52])
            hint = np.array([0.75, -0.6, 0.35])
        P[b], P[c] = two(P[a], wrist, l1, l2, hint)
        # rest frames: along the bone, and the axis the elbow bends about
        bend = np.cross(h[b] - h[a], h[c] - h[b])
        new = np.cross(P[b] - P[a], P[c] - P[b])
        R[a] = frame(P[b] - P[a], new) @ frame(h[b] - h[a], bend).T
        R[b] = frame(P[c] - P[b], new) @ frame(h[c] - h[b], bend).T
        t, k, f = (B[n + s] for n in ('thigh_', 'calf_', 'foot_'))
        l1, l2 = np.linalg.norm(h[k] - h[t]), np.linalg.norm(h[f] - h[k])
        leg = (l1 + l2) / 0.87
        ankle = np.array([side * 0.150, -0.415 * leg, 0.06])
        P[k], P[f] = two(P[t], ankle, l1, l2, np.array([side * 0.42, 0.25, -1.0]))
        R[t] = frame(P[k] - P[t], [1, 0, 0]) @ frame(h[k] - h[t], [1, 0, 0]).T
        R[k] = frame(P[f] - P[k], [1, 0, 0]) @ frame(h[f] - h[k], [1, 0, 0]).T
        R[f] = turn(Y, -side * np.radians(9)) @ turn(X, np.radians(7))
    # fingers: curled about the line across the knuckles
    n = len(NAMES)
    FR, FP = np.zeros((30, 3, 3)), np.zeros((30, 3))
    for j, s in enumerate('rl'):
        c, i = B['hand_' + s], 15 * j
        across = unit(fingers[i + 3][0] - fingers[i + 12][0])
        for f in range(5):
            Q, p = R[c], P[c] + R[c] @ (fingers[i + 3 * f][0] - h[c])
            curl = (38, 42, 30) if f == 0 else (66, 78, 48)
            for k in range(3):
                q = i + 3 * f + k
                if f == 0:
                    a = unit(np.cross(fingers[i + 1][1] - fingers[i][0], fingers[i + 6][0] - h[c]))
                    a = a if (np.cross(a, fingers[q][1] - fingers[q][0]) @ (fingers[i + 7][1] - fingers[i][0])) > 0 else -a
                    a = unit(a + (0.55 if k else 0.2) * across * np.sign(np.cross(across, fingers[i + 6][1] - fingers[i + 6][0]) @ (fingers[i + 7][1] - fingers[i + 6][0])))
                else:
                    a = across * (1 if np.cross(across, fingers[q][1] - fingers[q][0]) @ (fingers[i + 8][1] - fingers[i + 6][0] - (fingers[i + 6][1] - fingers[i + 6][0]) * 2.4) > 0 else -1)
                Q = Q @ turn(a, np.radians(curl[k]))
                FR[q], FP[q] = Q, p
                p = p + Q @ (fingers[q][1] - fingers[q][0])
    return R, P, FR, FP, h, fingers


def skin(v, pose, w=None):
    """The skin of the rest pose in the riding pose."""
    R, P, FR, FP, h, fingers = pose
    rest = body.game(v)[:body.BODY]
    w = body.weights() if w is None else w
    out = np.zeros_like(rest)
    for i in range(len(NAMES) + 30):
        r, p, o = (R[i], P[i], h[i]) if i < len(NAMES) else (FR[i - len(NAMES)], FP[i - len(NAMES)], fingers[i - len(NAMES)][0])
        m = w[:, i] > 0
        out[m] += w[m, i:i + 1] * ((rest[m] - o) @ r.T + p)
    return out
