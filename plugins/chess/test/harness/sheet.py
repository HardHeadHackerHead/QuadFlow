# Contact sheets for shoot.mjs: python sheet.py <shotsDir> <outDir> [scale]
# Contact sheet per state: all sizes side by side, scaled to a fixed height per row.
import sys, os, glob
from PIL import Image, ImageDraw
d = sys.argv[1]; out = sys.argv[2]
os.makedirs(out, exist_ok=True)
states = sorted({os.path.basename(f).split('__')[0] for f in glob.glob(os.path.join(d, '*__*.png'))})
for st in states:
    files = sorted(glob.glob(os.path.join(d, f'{st}__*.png')), key=lambda f: [int(x) for x in f.rsplit('__',1)[1][:-4].split('x')])
    ims = []
    for f in files:
        w, h = [int(x) for x in f.rsplit('__', 1)[1][:-4].split('x')]
        ims.append(Image.open(f).crop((0, 0, w, h)))
    scale = float(sys.argv[3]) if len(sys.argv) > 3 else 0.42
    tiles = [im.resize((int(im.width*scale), int(im.height*scale))) for im in ims]
    W = sum(t.width for t in tiles) + 12*(len(tiles)+1); H = max(t.height for t in tiles) + 40
    sheet = Image.new('RGB', (W, H), (40, 40, 48)); dr = ImageDraw.Draw(sheet)
    x = 12
    for f, t in zip(files, tiles):
        dr.text((x, 6), f.rsplit('__',1)[1][:-4], fill=(220,220,220))
        sheet.paste(t, (x, 24)); dr.rectangle([x-1, 23, x+t.width, 24+t.height], outline=(120,120,140))
        x += t.width + 12
    sheet.save(os.path.join(out, f'{st}.png'))
print(states)
