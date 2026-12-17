"""Draw the Napkin Sketch app icons (a square of grid paper with a pencil loop and a small 3D block).
Writes icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png into v2.  Run: python checks/make_icons.py"""
import os
from PIL import Image, ImageDraw

OUT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def draw(size, inset):
    S = size * 4
    img = Image.new('RGB', (S, S), (29, 33, 38))
    d = ImageDraw.Draw(img)
    a, b = S * inset, S * (1 - inset)
    d.rounded_rectangle([a, a, b, b], radius=S * 0.06, fill=(255, 255, 255))
    step = (b - a) / 8
    for i in range(1, 8):
        c = (201, 214, 230) if i % 4 == 0 else (232, 238, 245)
        d.line([(a + i * step, a), (a + i * step, b)], fill=c, width=max(1, S // 200))
        d.line([(a, a + i * step), (b, a + i * step)], fill=c, width=max(1, S // 200))
    # a hand-drawn plate with a hole
    w = max(2, S // 45)
    d.rounded_rectangle([a + step * 1.2, a + step * 1.4, a + step * 5.6, a + step * 4.6], radius=step * 0.5, outline=(17, 17, 17), width=w)
    d.ellipse([a + step * 2.6, a + step * 2.2, a + step * 4.0, a + step * 3.6], outline=(17, 17, 17), width=w)
    # the blue 3D block
    bx, by, bs = a + step * 4.3, a + step * 5.0, step * 2.6
    top = [(bx, by), (bx + bs * 0.5, by - bs * 0.28), (bx + bs, by), (bx + bs * 0.5, by + bs * 0.28)]
    d.polygon(top, fill=(120, 175, 245))
    d.polygon([(bx, by), (bx + bs * 0.5, by + bs * 0.28), (bx + bs * 0.5, by + bs * 0.9), (bx, by + bs * 0.62)], fill=(47, 125, 225))
    d.polygon([(bx + bs, by), (bx + bs * 0.5, by + bs * 0.28), (bx + bs * 0.5, by + bs * 0.9), (bx + bs, by + bs * 0.62)], fill=(30, 90, 170))
    return img.resize((size, size), Image.LANCZOS)

for name, size, inset in [('icon-192.png', 192, 0.08), ('icon-512.png', 512, 0.08), ('icon-maskable-512.png', 512, 0.18), ('apple-touch-icon.png', 180, 0.08)]:
    draw(size, inset).save(os.path.join(OUT, name))
    print('wrote', name, flush=True)
print('DONE')
