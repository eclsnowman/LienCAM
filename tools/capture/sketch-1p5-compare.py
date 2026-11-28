"""Place unpainted production crops beside the approved ladder's 1.5 px crops."""
import hashlib
import json
import subprocess
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageStat

root = Path('.test-scratch/src/tests/evidence/sketch-1p5')
records = json.loads((root / 'capture-records.json').read_text())['records']
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 17)
results = []
for colour in ['blue', 'red']:
    sheet = Image.new('RGB', (880, 1010), '#111418')
    draw = ImageDraw.Draw(sheet)
    draw.text((12, 10), f'{colour.upper()} | approved ladder 1.5 px / production | 2x nearest neighbour', font=font, fill='white')
    draw.text((12, 38), 'Approved ladder', font=font, fill='white')
    draw.text((452, 38), 'Production New UI (no render overrides)', font=font, fill='white')
    for row, phase in enumerate(['finished', 'step2']):
        rec = next(r for r in records if r.get('colour') == colour and r.get('phase') == phase)
        c = rec['clip']
        full = Image.open(root / rec['name']).convert('RGB')
        assert full.size == (1600, 1000)
        crop = full.crop((c['x'], c['y'], c['x'] + 220, c['y'] + 220))
        ref_path = f'src/tests/evidence/sketch-ladder/raw-{colour}-{phase}-plain-1.5.png'
        approved_bytes = subprocess.check_output(['git', 'show', f'codex/sketch-width-ladder:{ref_path}'])
        approved = Image.open(BytesIO(approved_bytes)).convert('RGB')
        assert crop.size == approved.size == (220, 220)
        crop.save(root / f'crop-{colour}-{phase}.png', optimize=True)
        diff = ImageChops.difference(crop, approved)
        stats = ImageStat.Stat(diff)
        changed = [(x, y) for y in range(220) for x in range(220) if diff.getpixel((x, y)) != (0, 0, 0)]
        max_delta = max(max(pixel) for pixel in diff.getdata())
        assert len(changed) <= 1 and max_delta <= 1, 'Production must match within one RGB level at one pixel'

        results.append({'colour': colour, 'phase': phase, 'approvedPath': ref_path,
                        'approvedSha256': hashlib.sha256(approved_bytes).hexdigest(),
                        'productionScreenshotSha256': hashlib.sha256((root / rec['name']).read_bytes()).hexdigest(),
                        'exactPixels': diff.getbbox() is None, 'maxChannelDelta': max_delta, 'changedCoordinates': changed, 'meanAbsoluteRgbError': sum(stats.mean) / 3,
                        'changedPixels': sum(p != (0, 0, 0) for p in diff.getdata()), 'totalPixels': 220 * 220})
        top = 70 + row * 470
        draw.text((12, top), 'Finished circle + diagonal' if phase == 'finished' else 'Rubber-band circle + diagonal', font=font, fill='#cbd5e1')
        for col, im in enumerate([approved, crop]):
            sheet.paste(im.resize((440, 440), Image.Resampling.NEAREST), (col * 440, top + 25))
    sheet.save(root / f'compare-{colour}.png', optimize=True)
(root / 'comparison.json').write_text(json.dumps(results, indent=2) + '\n')
print(json.dumps(results, indent=2))
