#!/usr/bin/env python3
"""Новогодний слой для роликов (14.12.2026, владелец: «новогодний вайб в роликах после 16 декабря»).
Один прозрачный клип на все ролики: падающий снег по всему кадру и гирлянда огоньков вдоль верхнего края, мерцает.
Рисуется в 540×960 (наложение растягивает до 1080×1920), 30 кадров/с, 30 с, ProRes 4444 с альфой → соцсети/_3d/newyear.mov.
Запуск один раз: nice -n 15 python3 tools/social/newyear_fx.py. reels.py накладывает его флагом --newyear."""
import math, pathlib, random, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFilter
W, H, FPS, SEC = 540, 960, 30, 30
OUT = pathlib.Path(__file__).resolve().parents[2].parent / 'соцсети' / '_3d' / 'newyear.mov'
rnd = random.Random(2026)
flakes = [dict(x=rnd.uniform(0, W), y=rnd.uniform(-H, H), r=rnd.uniform(1.4, 4.2), v=rnd.uniform(25, 70),
               a=rnd.uniform(0.35, 0.85), ph=rnd.uniform(0, 6.28), sw=rnd.uniform(6, 18)) for _ in range(220)]
COLORS = [(255, 214, 102), (255, 99, 99), (120, 220, 140), (110, 180, 255)]
bulbs = []
for i in range(19):   # провисающая нить: две дуги по ширине кадра
    x = 10 + i * (W - 20) / 18
    y = 22 + 22 * math.sin(math.pi * ((i % 9.5) / 9.5))
    bulbs.append((x, y, COLORS[i % 4], rnd.uniform(0, 6.28)))
tmp = pathlib.Path(tempfile.mkdtemp(prefix='ny'))
for f in range(FPS * SEC):
    t = f / FPS
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    pts = [(b[0], b[1]) for b in bulbs]
    d.line(pts, fill=(30, 70, 40, 230), width=3)
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0)); g = ImageDraw.Draw(glow)
    for x, y, c, ph in bulbs:
        k = 0.55 + 0.45 * math.sin(t * 3 + ph)
        g.ellipse((x - 15, y - 9, x + 15, y + 21), fill=c + (int(140 * k),))
        d.ellipse((x - 7, y, x + 7, y + 15), fill=c + (int(170 + 85 * k),))
    im = Image.alpha_composite(glow.filter(ImageFilter.GaussianBlur(6)), im); d = ImageDraw.Draw(im)
    for s in flakes:
        y = (s['y'] + s['v'] * t) % (H + 40) - 20
        x = (s['x'] + s['sw'] * math.sin(t * 1.3 + s['ph'])) % W
        d.ellipse((x - s['r'], y - s['r'], x + s['r'], y + s['r']), fill=(255, 255, 255, int(255 * s['a'])))
    im.save(tmp / ('%04d.png' % f))
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', str(tmp / '%04d.png'), '-c:v', 'prores_ks',
                '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-threads', '2', str(OUT)], check=True)
print(OUT, OUT.stat().st_size // 1024, 'КБ')
