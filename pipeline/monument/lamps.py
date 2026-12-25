"""
Floodlights of the statues: place in the frame the app uses (metres; x to the right, y up, the statue looks along -z) and strength. Negative strength: they
stand on the ground and shine upwards. Each is turned to the axis of the statue, at the height AIM names (first those above, then those on the ground).
pipeline/landmarks.py builds the lamps there, build.py works out what their light reaches, the app lights with them at night.
"""
import math


def ring(radius, y, strength, *degrees):
    """Lamps on a circle, degrees clockwise from the front."""
    return [(round(radius * math.sin(math.radians(a)), 4), y, round(-radius * math.cos(math.radians(a)), 4), strength) for a in degrees]


# Statue of Honour (out of the photographs of 2021, 2022 and 2023, to about a hand's breadth on the left side; the right side as its mirror image): four masts
# beside the steps, and a box in the flower bed before each side
ONUR = ring(6.02, 3.95, 1.70, 52.1) + ring(6.30, 3.95, 1.70, 125.0, 235.0) + ring(6.02, 3.95, 1.70, 307.9) + ring(6.02, 0.07, -0.24, 0, 90, 180, 270)
ONUR_AIM = (7.0, 2.6)
# on the foredeck of the Bandirma: two small ones before the figure (assumed)
BANDIRMA = ring(2.0, 0.2, 0.10, -38, 38)
BANDIRMA_AIM = (1.3, 1.3)


def upright(lamps):
    """In the frame of the sculptors: x where the statue looks, y its left, z up."""
    return [(-z, -x, y, w) for x, y, z, w in lamps]
