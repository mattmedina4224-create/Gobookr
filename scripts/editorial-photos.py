"""Conventional (non-AI) processing for the Tovara editorial photo set:
white balance, exposure curve, gentle contrast and saturation, crop, resize, encode.
Every adjustment is a global tone/colour operation; no pixels are generated.

Usage: python3 scripts/editorial-photos.py public/images/editorial
Inputs: assets/editorial-masters/ (owner-supplied tonal edits of the Pexels originals) and its plan.json
(crop, focal point and output widths per slot). Credits: docs/service-photo-credits.md."""
import json, sys, os, glob
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'editorial-masters')
OUT = sys.argv[1]

def src(pid):
    return glob.glob(f'{SRC}/*-{pid}.webp')[0]

def grade(im, target=0.60, warmth=1.0, sat=0.94):
    a = np.asarray(im.convert('RGB'), np.float32) / 255.0
    lum = a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    # 1. White balance: partial grey-world on mid/bright, low-saturation pixels, then a touch of warmth.
    mx, mn = a.max(2), a.min(2)
    mask = (lum > 0.35) & (lum < 0.95) & ((mx - mn) < 0.12)
    ref = a[mask].mean(0) if mask.sum() > 500 else a.reshape(-1, 3).mean(0)
    gain = ref.mean() / np.maximum(ref, 1e-3)
    gain = 1 + 0.45 * (gain - 1)
    gain *= np.array([1.0 + 0.015 * warmth, 1.0, 1.0 - 0.025 * warmth], np.float32)
    a = np.clip(a * gain, 0, 1)
    # 2. Exposure: gamma so the median luminance lands near the target, then a soft highlight shoulder.
    lum = a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    med = float(np.median(lum))
    g = np.log(target) / np.log(max(min(med, 0.95), 0.05))
    g = float(np.clip(g, 0.55, 1.15))
    a = np.power(a, g)
    a = 1 - np.power(1 - a, 1.06)  # lift without clipping whites
    # 3. Gentle S-curve and saturation.
    a = a + 0.06 * (a - 0.5) * (1 - np.abs(2 * a - 1))
    lum = (a @ np.array([0.2126, 0.7152, 0.0722], np.float32))[..., None]
    a = lum + sat * (a - lum)
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))

def crop(im, aspect, fx, fy, zoom=1.0):
    W, H = im.size
    if W / H > aspect:
        h = H / zoom; w = h * aspect
    else:
        w = W / zoom; h = w / aspect
    x = min(max(fx * W - w / 2, 0), W - w); y = min(max(fy * H - h / 2, 0), H - h)
    return im.crop((round(x), round(y), round(x + w), round(y + h)))

def save(im, base, widths, aspect):
    out = []
    for w in widths:
        h = round(w / aspect)
        if w > im.width + 2:
            continue
        r = im.resize((w, h), Image.LANCZOS)
        r.save(f'{base}-{w}.webp', 'WEBP', quality=80, method=6)
        r.save(f'{base}-{w}.avif', 'AVIF', quality=58, speed=4)
        out.append(w)
    return out

PLAN = json.load(open(os.path.join(SRC, 'plan.json')))
os.makedirs(OUT, exist_ok=True)
report = {}
for name, p in PLAN.items():
    g = grade(Image.open(src(p['id'])), p.get('target', 0.60), p.get('warmth', 1.0), p.get('sat', 0.94))
    c = crop(g, p['aspect'], p['fx'], p['fy'], p.get('zoom', 1.0))
    report[name] = {'id': p['id'], 'crop': c.size, 'widths': save(c, f"{OUT}/{name}", p['widths'], p['aspect'])}
    # Small thumbnail for chips and search shortcuts.
    if p.get('thumb'):
        t = crop(g, 1.0, p['fx'], p['fy'], p.get('thumb_zoom', 1.4)).resize((160, 160), Image.LANCZOS)
        t.save(f'{OUT}/{name}-thumb.webp', 'WEBP', quality=78, method=6)
print(json.dumps(report))
