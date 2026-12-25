"""Build the small moving-hand fake-webcam fixture from an open.mjpeg frame.

Run from the repository root with Python + Pillow:
    python tests/tools/make-pan-fixture.py
The test fixture is deterministic, so it only needs regenerating if its
design changes; the generated MJPEG is checked in for normal test runs.
"""

from io import BytesIO
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "tests" / "fixtures" / "open.mjpeg"
OUTPUT = ROOT / "tests" / "fixtures" / "pan.mjpeg"

WIDTH, HEIGHT = 640, 480
FPS = 10
DURATION = 7.2
PERIOD = 1.0 / FPS


def smooth(a: float, b: float, t: float) -> float:
    if t <= a:
        return 0.0
    if t >= b:
        return 1.0
    u = (t - a) / (b - a)
    return u * u * (3 - 2 * u)


def pose(t: float):
    # Hold centre → right → sweep all the way left → lift while returning →
    # centre. Keeping both a right and a left excursion in every 7.2s loop
    # makes the two-sided steering assertion independent of clip start phase.
    right = smooth(0.5, 1.3, t) - 2 * smooth(1.7, 2.9, t) + smooth(3.9, 5.1, t)
    lift = smooth(3.8, 4.7, t) - smooth(5.8, 6.6, t)
    return round(110 * right), round(-76 * lift)


def main() -> None:
    # Pillow decodes the first JPEG of the concatenated MJPEG stream.
    source = Image.open(SOURCE).convert("RGB")
    assert source.size == (WIDTH, HEIGHT)
    frame_count = round(DURATION * FPS)
    with OUTPUT.open("wb") as output:
        for index in range(frame_count):
            dx, dy = pose(index * PERIOD)
            frame = Image.new("RGB", (WIDTH, HEIGHT), (12, 12, 12))
            frame.paste(source, (dx, dy))
            buf = BytesIO()
            frame.save(buf, format="JPEG", quality=72, optimize=True)
            output.write(buf.getvalue())
    print(f"wrote {OUTPUT} ({OUTPUT.stat().st_size:,} bytes, {frame_count} frames at {FPS} fps)")


if __name__ == "__main__":
    main()
