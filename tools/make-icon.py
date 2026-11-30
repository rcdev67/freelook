"""Erzeugt das Programmsymbol build/icon.ico und build/icon.png.

Das Symbol ist ein eigenes Zeichen: ein weißes F auf blauem Grund. Es wird
aus diesem Skript erzeugt und nicht von Hand bearbeitet; wer es ändern will,
ändert die Zahlen hier und lässt das Skript laufen.

Aufruf: py -3 tools/make-icon.py   (braucht Pillow)
"""

import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'build')
BLUE = (15, 108, 189, 255)
WHITE = (255, 255, 255, 255)


def draw(size: int) -> Image.Image:
    # Viermal so groß zeichnen und verkleinern, damit die Kanten glatt werden.
    scale = 4
    s = size * scale
    image = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    pen = ImageDraw.Draw(image)
    pen.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.2), fill=BLUE)
    # Das F aus drei Balken: Stamm, oberer Arm, mittlerer Arm.
    unit = s / 16
    box = lambda x0, y0, x1, y1: pen.rounded_rectangle([x0 * unit, y0 * unit, x1 * unit, y1 * unit], radius=unit * 0.45, fill=WHITE)
    box(5.0, 3.6, 7.3, 12.4)
    box(5.0, 3.6, 11.4, 5.8)
    box(5.0, 7.0, 10.2, 9.1)
    return image.resize((size, size), Image.LANCZOS)


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    sizes = [16, 24, 32, 48, 64, 128, 256]
    draw(256).save(os.path.join(OUT, 'icon.ico'), sizes=[(n, n) for n in sizes])
    draw(512).save(os.path.join(OUT, 'icon.png'))
    print('Symbol erzeugt:', os.path.normpath(OUT))


if __name__ == '__main__':
    main()
