"""アプリのアイコンを作る。

海の中から真上を見上げると、外の光は水面に丸い窓のように見える（光が水面で曲がるため）。
そこへ、潜った所から広がる波紋を立てると、窓の縁がちぎれて輪になる。その形を、昇った月に見える色で描く。

画面の点ごとに、波の傾きのぶんだけ光を曲げ（スネルの法則）、外の光が届くかどうかを計算する。
作り手が決めたのは、波紋の強さと間隔、色、大きさ。細かすぎるかけらと傷は消している。

使い方：python scripts/make-icon.py（numpy・scipy・Pillow が要る）
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SEED = 324
WATER = 1.34                          # 水の屈折率
RIM = np.tan(np.radians(48.3))        # 静かな水面での、窓の縁
RIPPLE, RIPPLE_GAP = 0.15, 0.33       # 潜った所から広がる波紋の、傾きと間隔（目の深さを 1 とする）
SWELL, SWELL_LENGTH = 0.018, 0.6      # まわりから来る弱い波

INK = [(0, '#f6ebd4'), (.75, '#f3e5c8'), (1.05, '#cdd3c2'), (1.4, '#86aeb3'), (1.9, '#467c8d'), (2.6, '#2a5768')]
SEA = [(0, '#0f3445'), (.5, '#0a2332'), (1, '#030a11')]


def linear(c):
    return (np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255) ** 2.2


def ramp(t, stops):
    cs = np.array([linear(c) for _, c in stops])
    return np.stack([np.interp(t, [p for p, _ in stops], cs[:, k]) for k in range(3)], -1)


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def moon(fov, cy, n=2048):
    """見上げた水面。(縦の位置 0..1, 色, 光の届き方 0..1) を返す"""
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    y = (yy + .5) / n
    k = 2 * np.tan(np.radians(fov / 2))
    X, Y = ((xx + .5) / n - .5) * k, (y - cy) * k
    R = np.hypot(X, Y)
    rng = np.random.default_rng(SEED)
    sx, sy = np.zeros_like(X), np.zeros_like(X)
    first = rng.uniform(0, 6.283)
    for i in range(7):
        th = first + i * 2.39996 + rng.normal(0, .25)
        kk = 6.283 / (SWELL_LENGTH * rng.uniform(.8, 1.25))
        c = np.cos(kk * (X * np.cos(th) + Y * np.sin(th)) + rng.uniform(0, 6.283)) * SWELL * np.sqrt(2 / 7)
        sx += c * np.cos(th)
        sy += c * np.sin(th)
    # 波紋の輪は少しゆがみ、向きによって強さが違う
    az = np.arctan2(Y, X)
    wobble = sum(np.cos(j * az + rng.uniform(0, 6.283)) * w for j, w in ((2, .35), (3, .30), (5, .22)))
    gain = 1 + .45 * sum(np.cos(j * az + rng.uniform(0, 6.283)) for j in (2, 3, 4)) / 1.7
    c = np.cos(6.283 / RIPPLE_GAP * R + wobble) * RIPPLE * gain / np.maximum(R, .05)
    calm = smooth(0, .6, R)
    sx, sy = (sx + c * X) * calm, (sy + c * Y) * calm
    # 水面で曲がって、外の光が目に届く割合
    ci = np.maximum((1 - (X * sx + Y * sy)) / (np.sqrt(R * R + 1) * np.sqrt(sx * sx + sy * sy + 1)), 1e-4)
    k2 = 1 - WATER ** 2 * (1 - ci * ci)
    ct = np.sqrt(np.maximum(k2, 0))
    rs = ((WATER * ci - ct) / (WATER * ci + ct)) ** 2
    rp = ((ci - WATER * ct) / (ci + WATER * ct)) ** 2
    m = smooth(.10, .72, np.where(k2 > 0, 1 - (rs + rp) / 2, 0)).astype(np.float32)
    # 小さなかけらと、月の中の小さな傷を消す
    lit, count = ndimage.label(m[::4, ::4] > .02)
    small = np.isin(lit, [i + 1 for i, v in enumerate(ndimage.sum(lit > 0, lit, range(1, count + 1)) / lit.size) if v < .0011])
    dark, count = ndimage.label(m[::4, ::4] < .98)
    nick = np.isin(dark, [i + 1 for i, v in enumerate(ndimage.sum(dark > 0, dark, range(1, count + 1)) / dark.size) if v < .0022]) & (R[::4, ::4] < RIM)
    grow = lambda q: np.repeat(np.repeat(ndimage.binary_dilation(q, iterations=2), 4, 0), 4, 1)
    m = np.where(grow(nick), 1, np.where(grow(small), 0, m))
    return y, ramp(R / RIM, INK), m


def image(a):
    v = np.clip(a, 0, 1) ** (1 / 2.2) * 255 + np.random.default_rng(1).uniform(-.5, .5, a.shape)
    return Image.fromarray(np.clip(v + .5, 0, 255).astype(np.uint8))


def icon(fov, cy):
    y, ink, m = moon(fov, cy)
    m = m[..., None]
    return image(ramp(y, SEA) * (1 - m) + ink * m)


if __name__ == '__main__':
    full = icon(fov=135, cy=.48)
    for path, size in (('public/icon-512x512.png', 512), ('public/icon-192x192.png', 192), ('app/apple-icon.png', 180)):
        full.resize((size, size), Image.LANCZOS).save(ROOT / path, optimize=True)
    # ブラウザのタブは小さいので、月を大きくする
    tab = icon(fov=118, cy=.5)
    tab.resize((48, 48), Image.LANCZOS).save(ROOT / 'app/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    # SNS のカードに置く、背景のない月
    _, ink, m = moon(fov=126, cy=.5)
    cut = image(ink).convert('RGBA')
    cut.putalpha(Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)))
    cut.resize((720, 720), Image.LANCZOS).save(ROOT / 'app/og-moon.png', optimize=True)
