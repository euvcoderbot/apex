#!/usr/bin/env python3
"""Makes the site's font file, assets/fonts/inter/inter-apex.woff2, from Inter's Latin file beside this script: the weights the site uses (400 to 800), every
optical size, and the characters it writes. 72 KB become 35. Needs fonttools and brotli. A character left out here is drawn in the reader's own font."""
import os
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

here = os.path.dirname(os.path.abspath(__file__)); source = os.path.join(here, 'inter-latin-opsz-normal.woff2'); out = os.path.join(here, '../assets/fonts/inter/inter-apex.woff2')
UNUSED = set(map(ord, '¡¢£¤¥¦§¨ª«¬®¯´µ¶¸¹º»¼½¾¿ˆ˚˜ʻʼ‹›⁄ÐðÞþ\u0300\u0301\u0303\u0304\u0308\u0309\u0323'))
font = instancer.instantiateVariableFont(TTFont(source, lazy=False), {'wght': (400, 800)}); font.flavor = None; font.save(out + '.tmp'); font = TTFont(out + '.tmp', lazy=False)
options = subset.Options(); options.layout_features = ['calt', 'ccmp', 'locl', 'tnum', 'kern', 'mark', 'mkmk']; options.hinting = False; options.glyph_names = False
cut = subset.Subsetter(options); cut.populate(unicodes=set(font.getBestCmap()) - UNUSED); cut.subset(font); font.flavor = 'woff2'; font.save(out); os.remove(out + '.tmp')
print(f'{os.path.getsize(out) / 1024:.1f} KB, {len(font.getBestCmap())} characters')
