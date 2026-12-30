"""Soft edges for the drivers' cut-outs.

A cut-out made of pixels that are either there or not has a jagged outline, and its last pixels still hold the old background: a white or dark rim
on the team's colour. soften() smooths the outline, takes a little off it, lets it run out over two pixels, and gives the edge the colours just inside it.

Background left in a cut-out is taken out by hand: scripts/data/portrait-cuts.json, polygons in the photo's own 256 pixels.
Usage: python scripts/portrait_edges.py driver_id [...]   once a photo: it works on the cut-out as it was made, not on its own result.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

OUT = Path(__file__).resolve().parent.parent / 'assets' / 'drivers'
CUTS = Path(__file__).resolve().parent / 'data' / 'portrait-cuts.json'
FACES = CUTS.with_name('portrait-faces.json')
PAD, FINE = 24, 4
# Every face the same size, eyes to chin, in a square of 256, its middle here and the top of the head this far down.
FACE, MIDDLE, ABOVE = 82, 132, 8
# Where the old background shines far into the hair, more comes off.
DEEP = {'colapinto': {'trim': 3, 'ramp': 3, 'rim': 9}}


def step(x, low, high):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def without(picture, cuts):
    hole = Image.new('L', picture.size, 0)
    for polygon in cuts:
        ImageDraw.Draw(hole).polygon([tuple(p) for p in polygon], fill=255)
    kept = 1 - step(nd.gaussian_filter(np.array(hole) / 255., 1.1), .15, .75)
    picture.putalpha(Image.fromarray(np.round(np.array(picture)[..., 3] * kept).astype('uint8')))
    return picture


def person(solid):
    """The largest piece, its holes filled."""
    parts, n = nd.label(solid)
    if n > 1:
        solid = parts == 1 + np.argmax(nd.sum(solid, parts, range(1, n + 1)))
    return nd.binary_fill_holes(solid)


def fade(picture, over=22):
    """Where the photo itself ended inside the square, a shoulder or the chest stops at a straight line: it runs out there instead. Never the top, and never a cheek: only the outermost line counts."""
    data = np.array(picture).astype(float)
    # The left side, the bottom and the right side in turn, each brought to the left.
    for turn in (0, 3, 2):
        side = np.rot90(data, turn)
        solid = side[..., 3] > 60
        first = np.where(solid.any(1), solid.argmax(1), 999)
        at = int(first.min())
        rows = np.where(first <= at + 1)[0]
        # Upside down on the right side.
        rows = len(first) - 1 - rows if turn == 2 else rows
        foot = len(first) - 1 - int((np.array(picture)[..., 3] > 60).any(1)[::-1].argmax())
        # A cap's peak can be the outermost too: beside him, the line has to be low down.
        scale = len(first) / 256
        if 1 < at < 200 * scale and len(rows) > 24 * scale and (turn == 3 or rows.mean() > .6 * foot):
            side[..., 3] *= step(np.arange(side.shape[1]), at - 1, at + over * scale * (1.6 if turn == 3 else 1))[None, :]
    return Image.fromarray(np.round(data).astype('uint8'), 'RGBA')


def frame(picture, face):
    """Every driver's head at one size. face: [height of the eyes, of the chin, the middle of the head]. A head the photo cut off stands at the very top, where the tile's own edge hides the cut."""
    eyes, chin, middle = face
    scale = max(.55, min(1.14, FACE / (chin - eyes)))
    alpha = np.array(picture)[..., 3]
    top = int((alpha > 60).any(1).argmax())
    size = round(256 * scale)
    out = Image.new('RGBA', (256, 256))
    out.paste(picture.resize((size, size), Image.LANCZOS), (round(MIDDLE - middle * scale), 0 if top < 3 else round(ABOVE - top * scale)))
    return out


def tidy(picture, cuts=()):
    """A cut-out that has soft edges already: what is nearly nothing goes, the person is solid, and only what hangs on him stays."""
    data = np.array(without(picture.convert('RGBA'), cuts)).astype(float)
    alpha = np.clip((data[..., 3] / 255 - .12) / .83, 0, 1)
    body = person(nd.binary_opening(alpha > .5, np.ones((3, 3))))
    alpha = np.where(nd.binary_erosion(body, iterations=3), 1, alpha) * nd.binary_dilation(body, iterations=7)
    return Image.fromarray(np.round(np.dstack([data[..., :3], alpha * 255])).astype('uint8'), 'RGBA')


def soften(picture, cuts=(), trim=.9, ramp=2.2, rim=3.4):
    """picture: RGBA. cuts: polygons of background that was left in, in its pixels. trim: taken off the outline; ramp: over which it runs out; rim: how far in the old background shows."""
    data = np.pad(np.array(without(picture.convert('RGBA'), cuts)), ((PAD, PAD), (PAD, PAD), (0, 0)), mode='edge').astype(float)
    # Specks and hairs of background, one or two pixels wide, are no part of the person.
    solid = person(nd.binary_opening(data[..., 3] > 127, np.ones((3, 3))))
    fine = nd.gaussian_filter(np.kron(solid, np.ones((FINE, FINE))), FINE * 1.3) > .5
    away = (nd.distance_transform_edt(fine) - nd.distance_transform_edt(~fine)) / FINE
    h, w = solid.shape
    inside = away.reshape(h, FINE, w, FINE)
    alpha = step(inside, trim, trim + ramp).mean(axis=(1, 3))
    depth = inside.mean(axis=(1, 3))
    # The edge takes its colours from the person just inside it.
    sure = (depth > rim) & (data[..., 3] > 127)
    spread = ((1.4, 1), (4, 1e-3), (9, 1e-6))
    weight = sum(nd.gaussian_filter(sure.astype(float), a) * k for a, k in spread)
    near = np.stack([sum(nd.gaussian_filter(data[..., c] * sure, a) * k for a, k in spread) / np.maximum(weight, 1e-12) for c in range(3)], -1)
    own = step(depth, rim - 1.6, rim + .8)[..., None]
    out = np.dstack([np.clip(data[..., :3] * own + near * (1 - own), 0, 255), alpha * 255])[PAD:-PAD, PAD:-PAD]
    return Image.fromarray(np.round(out).astype('uint8'), 'RGBA')


def finish(picture, driver=''):
    """Any cut-out as the site shows it."""
    alpha = np.array(picture.convert('RGBA'))[..., 3]
    soft = ((alpha > 8) & (alpha < 247)).mean() > .004
    # A photo fetched anew has another frame than the one the cuts were drawn on, so it is given no driver.
    cuts = cuts_of(driver) if driver else ()
    done = tidy(picture, cuts) if soft else soften(picture, cuts, **DEEP.get(driver, {}))
    face = json.loads(FACES.read_text(encoding='utf-8')).get(driver)
    return fade(frame(done, face) if face else done)


def save(picture, driver, out=OUT):
    """The photo, and the one lists show, up to 56 px wide: half its size."""
    (out / 'small').mkdir(parents=True, exist_ok=True)
    picture.save(out / f'{driver}.webp', 'WEBP', quality=90, alpha_quality=95, method=6)
    # A small one is cut closer where the photo ended high up, so little of the square stays empty.
    side = picture.width
    foot = side - int((np.array(picture)[..., 3] > 200).any(1)[::-1].argmax())
    near = max(round(side * .82), min(side, foot))
    left = min(side - near, max(0, round(side * MIDDLE / 256 - near / 2)))
    picture.crop((left, 0, left + near, near)).resize((128, 128), Image.LANCZOS).save(out / 'small' / f'{driver}.webp', 'WEBP', quality=84, alpha_quality=95, method=6)


def cuts_of(driver):
    return json.loads(CUTS.read_text(encoding='utf-8')).get(driver, []) if CUTS.exists() else []


def main(drivers, out=OUT):
    for driver in drivers:
        save(finish(Image.open(OUT / f'{driver}.webp'), driver), driver, out)


if __name__ == '__main__':
    main(sys.argv[1:])
