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
    # Hold centre → slide right → return → lift the hand → return to centre.
    right = smooth(1.0, 2.0, t) - smooth(4.0, 5.0, t)
    lift = smooth(3.8, 4.8, t) - smooth(5.8, 6.8, t)
    return round(130 * right), round(-82 * lift)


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
