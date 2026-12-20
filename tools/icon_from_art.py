# Run from the repo root: python3 tools/icon_from_art.py
# Turns the supplied icon artwork (rounded tile on transparency) into opaque,
# full-bleed square app icons: the tile's own edge colours are extended into the
# corners so iOS can apply its own squircle mask with no transparent or black edges.
from PIL import Image
import numpy as np

src = Image.open('icons/source/lewloops-icon-art.png').convert('RGBA')
a = np.array(src.split()[3])
ys, xs = np.where(a > 200)
x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
side = max(x1 - x0, y1 - y0)
cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
tile = src.crop((cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side))
arr = np.array(tile).astype(np.float32)
H, W = arr.shape[:2]
alpha = arr[..., 3]
fill = np.zeros((H, W, 3), np.float32)
inset = 6  # sample a few px inside the tile edge
last = None
rows = []
for y in range(H):
    xs_ = np.where(alpha[y] > 245)[0]
    rows.append((xs_.min() + inset, xs_.max() - inset) if len(xs_) > 2 * inset + 2 else None)
# rows with no tile take the nearest row that has one
valid = [i for i, r in enumerate(rows) if r]
for y in range(H):
    yy = min(valid, key=lambda v: abs(v - y))
    l, r = rows[yy]
    left, right = arr[yy, l, :3], arr[yy, r, :3]
    t = np.linspace(0, 1, W)[:, None]
    fill[y] = left * (1 - t) + right * t
    if rows[y]:
        fill[y, rows[y][0]:rows[y][1] + 1] = arr[y, rows[y][0]:rows[y][1] + 1, :3]
k = (alpha / 255.0)[..., None]
out = arr[..., :3] * k + fill * (1 - k)
img = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGB')
img = img.resize((1024, 1024), Image.LANCZOS)
img.save('icons/icon-1024.png')
for name, s in [('apple-touch-icon', 180), ('icon-192', 192), ('icon-512', 512)]:
    img.resize((s, s), Image.LANCZOS).save(f'icons/{name}.png', optimize=True)
img.resize((64, 64), Image.LANCZOS).save('icons/favicon-64.png', optimize=True)
print('tile', x0, y0, x1, y1, '->', side)
