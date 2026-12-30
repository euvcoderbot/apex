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
# Every portrait alike, in a square of 256: eyes to chin, how far down the eyes are, the middle of the head, and where the shoulders have run out below the chin.
FACE, EYES, MIDDLE, SHOULDERS = 84, 120, 128, 33
# Where the old background shines far into the hair, more comes off.
DEEP = {'colapinto': {'trim': 3, 'ramp': 3, 'rim': 9}}
# A coloured lamp behind the hair, down to this row: the hair gets its own brown back.
GLOW = {'colapinto': 60}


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


def crown(picture):
    """(the picture, how much higher it got). Where the photo cut a cap or the hair off at the top there is a flat line: the last rows are drawn out a little and rounded off, as the head goes on. Nothing below them changes."""
    data = np.array(picture)
    line = np.where(data[2, :, 3] > 127)[0]
    if len(line) < 9:
        return picture, 0
    # A flat line as wide as a cap was cut further down than one as wide as a tuft.
    wide = int(line[-1] - line[0])
    more, last = max(3, round(wide * .2)), max(8, min(34, round(wide * .3)))
    top = np.array(picture.crop((0, 0, picture.width, last)).resize((picture.width, last + more), Image.LANCZOS))
    tall = np.vstack([top, data[last:]]).astype(float)
    # From the head's own width there, up over a dome to the middle of the line.
    under = np.where(data[last, :, 3] > 127)[0]
    deep = last + more
    rows, columns = np.mgrid[0:tall.shape[0], 0:tall.shape[1]]
    up = np.clip((deep - rows) / (deep - .5), 0, 1)
    middle = (under[0] + under[-1]) / 2 * (1 - up) + (line[0] + line[-1]) / 2 * up
    half = (under[-1] - under[0] + 2) / 2 * np.sqrt(1 - up ** 2.3)
    tall[..., 3] *= np.where(rows < deep, step(half - np.abs(columns - middle), -.2, 2.4), 1)
    return Image.fromarray(np.round(tall).astype('uint8'), 'RGBA'), more


def frame(picture, face):
    """One head as large, as high and with as much shoulder as the next. face: [height of the eyes, of the chin, the middle of the head]."""
    eyes, chin, middle = face
    picture, more = crown(picture)
    scale = max(.6, min(1.35, FACE / (chin - eyes)))
    out = Image.new('RGBA', (256, 256))
    out.paste(picture.resize((round(picture.width * scale), round(picture.height * scale)), Image.LANCZOS), (round(MIDDLE - middle * scale), round(EYES - (eyes + more) * scale)))
    data = np.array(out).astype(float)
    rows, columns = np.mgrid[0:256, 0:256]
    foot = min(EYES + FACE + SHOULDERS, 255 - int((data[..., 3] > 60).any(1)[::-1].argmax()))
    data[..., 3] *= (1 - step(rows, foot - 36, foot)) * step(np.minimum(columns, 255 - columns), 0, 30)
    # Where the photo itself ended beside a shoulder, the shoulder runs out too.
    left = MIDDLE - middle * scale
    data[..., 3] *= step(np.minimum(columns - left, left + 255 * scale - columns), 0, 26)
    return Image.fromarray(np.round(data).astype('uint8'), 'RGBA')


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
    if driver in GLOW:
        data = np.array(picture.convert('RGBA')).astype(float)
        light = data[..., :3].mean(-1)
        lit = np.clip((data[..., 2] - data[..., 1] * 1.02) / 14, 0, 1) * (np.arange(len(data)) < GLOW[driver])[:, None]
        data[..., :3] += (light[..., None] * np.array([1.16, .98, .8]) * .8 - data[..., :3]) * nd.gaussian_filter(lit, .8)[..., None]
        picture = Image.fromarray(np.clip(np.round(data), 0, 255).astype('uint8'), 'RGBA')
    done = tidy(picture, cuts) if soft else soften(picture, cuts, **DEEP.get(driver, {}))
    face = json.loads(FACES.read_text(encoding='utf-8')).get(driver)
    done = fade(done)
    return frame(done, face) if face else done


def save(picture, driver, out=OUT):
    """The photo, and the one lists show, up to 56 px wide: half its size."""
    (out / 'small').mkdir(parents=True, exist_ok=True)
    picture.save(out / f'{driver}.webp', 'WEBP', quality=90, alpha_quality=95, method=6)
    side = picture.width
    small = picture.crop((round(side * .07), round(side * .03), round(side * .93), round(side * .89)))
    small.resize((128, 128), Image.LANCZOS).save(out / 'small' / f'{driver}.webp', 'WEBP', quality=84, alpha_quality=95, method=6)


def cuts_of(driver):
    return json.loads(CUTS.read_text(encoding='utf-8')).get(driver, []) if CUTS.exists() else []


def main(drivers, out=OUT):
    for driver in drivers:
        save(finish(Image.open(OUT / f'{driver}.webp'), driver), driver, out)


if __name__ == '__main__':
    main(sys.argv[1:])
