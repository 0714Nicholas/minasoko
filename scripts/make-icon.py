"""アプリのアイコンを作る。

海の中から真上を見上げると、外の光は水面に丸い窓のように見える（光が水面で曲がるため）。
そこへ、潜った所から広がる波紋を立てると、窓の縁がちぎれて輪になる。その形を、昇った月に見える色で描く。

画面の点ごとに、波の傾きのぶんだけ光を曲げ（スネルの法則）、外の光が届くかどうかを計算する。
作り手が決めたのは、波紋の強さと間隔、色、大きさ。細かすぎるかけらと傷は消している。

開いたときに出す月（components/openingMoon.ts）は、同じ形を線でなぞったもの。最初の HTML に入れられるよう、小さくする。

使い方：python scripts/make-icon.py（numpy・scipy・Pillow・contourpy が要る）
"""
from pathlib import Path

import contourpy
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


def unit(v):
    return v / np.hypot(*v)


def trace(q, t1, t2, tolerance=1.3):
    """点の並び q を、両端の向き t1・t2 から出る 3 次ベジェ曲線でなぞる（Schneider, 1990 の方法）。合わなければ 2 つに分ける"""
    length = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    t = length / length[-1]
    for _ in range(12):
        s = 1 - t
        b0, b1, b2, b3 = s ** 3, 3 * s * s * t, 3 * s * t * t, t ** 3
        a1, a2 = b1[:, None] * t1, b2[:, None] * t2
        rest = q - (b0 + b1)[:, None] * q[0] - (b2 + b3)[:, None] * q[-1]
        m11, m12, m22, x1, x2 = (a1 * a1).sum(), (a1 * a2).sum(), (a2 * a2).sum(), (a1 * rest).sum(), (a2 * rest).sum()
        det = m11 * m22 - m12 * m12
        l1, l2 = ((x1 * m22 - x2 * m12) / det, (m11 * x2 - m12 * x1) / det) if abs(det) > 1e-9 else (0, 0)
        if min(l1, l2) < length[-1] * 1e-3:
            l1 = l2 = length[-1] / 3
        p = np.array([q[0], q[0] + l1 * t1, q[-1] + l2 * t2, q[-1]])
        off = b0[:, None] * p[0] + b1[:, None] * p[1] + b2[:, None] * p[2] + b3[:, None] * p[3] - q
        far = np.hypot(*off.T)
        if far.max() < tolerance:
            return [p]
        # 曲線の上で、いちばん近い所へ寄せて、もう一度合わせる
        d1, d2 = 3 * np.diff(p, axis=0), 6 * np.diff(p, n=2, axis=0)
        v = (s * s)[:, None] * d1[0] + (2 * s * t)[:, None] * d1[1] + (t * t)[:, None] * d1[2]
        w = s[:, None] * d2[0] + t[:, None] * d2[1]
        slope = (v * v).sum(1) + (off * w).sum(1)
        t = np.clip(t - np.where(np.abs(slope) > 1e-9, (off * v).sum(1) / slope, 0), 0, 1)
        t[0], t[-1] = 0, 1
        if (np.diff(t) <= 0).any():
            break
    if len(q) < 12:
        return [p]
    k = int(np.clip(far.argmax(), 5, len(q) - 6))
    w = min(9, k, len(q) - 1 - k)
    middle = unit(q[k - w] - q[k + w])
    return trace(q[:k + 1], t1, middle, tolerance) + trace(q[k:], -middle, t2, tolerance)


def outline(line):
    """閉じた線を、SVG の線の形にする。とがった先は、とがったままにする"""
    q = line[:-1]
    ahead, behind = np.roll(q, -9, 0) - q, q - np.roll(q, 9, 0)
    turn = np.abs(np.arctan2(ahead[:, 0] * behind[:, 1] - ahead[:, 1] * behind[:, 0], (ahead * behind).sum(1)))
    tips = [i for i in np.where(turn > 1.1)[0] if turn[i] == turn[np.arange(i - 25, i + 26) % len(q)].max()]
    smooth_all = not tips
    if smooth_all:
        tips = [0]
    parts = []
    for i, start in enumerate(tips):
        stop = tips[(i + 1) % len(tips)]
        piece = q[np.arange(start, stop + 1 if stop > start else stop + 1 + len(q)) % len(q)]
        first = unit(np.roll(q, -9, 0)[start] - np.roll(q, 9, 0)[start]) if smooth_all else unit(piece[6] - piece[0])
        last = -first if smooth_all else unit(piece[-7] - piece[-1])
        parts += trace(piece, first, last)
    at = np.round(parts[0][0]).astype(int)
    path = f'M{at[0]} {at[1]}c'
    for p in parts:
        r = np.round(p).astype(int)
        path += ' '.join(str(v) for v in (r[1:] - at).ravel()) + ' '
        at = r[3]
    return path.strip().replace(' -', '-') + 'z', len(parts)


def hexcolour(r):
    v = np.clip(ramp(np.array([r]), INK)[0], 0, 1) ** (1 / 2.2) * 255
    return '#%02x%02x%02x' % tuple(np.round(v).astype(int))


def layers(m):
    """月、まわりの輪、波紋の順に、内側から分ける"""
    n = m.shape[0]
    rim = RIM / (2 * np.tan(np.radians(126 / 2))) * n
    lines = [l - 1 for l in contourpy.contour_generator(z=np.pad(m, 1), name='serial').lines(.5) if len(l) > 400]
    out = []
    for low, high in ((0, .88), (.88, 1.13), (1.13, 1.45), (1.45, 1.9)):
        # 輪の内側の縁も、輪と同じ組に入れる（奇数回囲まれた所だけを塗る）
        mine = [l for l in lines if low <= np.median(np.hypot(*(l - n / 2).T)) / rim < high]
        radius = np.concatenate([np.hypot(*(l - n / 2).T) for l in mine])
        near, far = (0 if low == 0 else radius.min()), radius.max()
        paths = [outline(l) for l in mine]
        out.append({'d': ''.join(p for p, _ in paths), 'r': int(round(far)),
                    'stops': [(round(float(r / far), 3), hexcolour(r / rim)) for r in np.linspace(near, far, 3)]})
    return n, out


if __name__ == '__main__':
    full = icon(fov=135, cy=.48)
    for path, size in (('public/icon-512x512.png', 512), ('public/icon-192x192.png', 192), ('app/apple-icon.png', 180)):
        full.resize((size, size), Image.LANCZOS).save(ROOT / path, optimize=True)
    # ブラウザのタブは小さいので、月を大きくする
    tab = icon(fov=118, cy=.5)
    # 開発用サーバー（next dev）は、透明度の入った形式（RGBA）の ico しか読めない
    tab.resize((48, 48), Image.LANCZOS).convert('RGBA').save(ROOT / 'app/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
    # SNS のカードに置く、背景のない月
    _, ink, m = moon(fov=126, cy=.5)
    n, parts = layers(m)
    rows = [f"  {{ d: '{p['d']}', r: {p['r']}, stops: {[list(s) for s in p['stops']]} }}," for p in parts]
    (ROOT / 'components/openingMoon.ts').write_text('\n'.join([
        '// scripts/make-icon.py が、アイコンと同じ月をなぞって作る。手では直さない。',
        '// 内側から順に、月、まわりの輪、波紋、いちばん外の波紋。r と stops は、中心からの距離で決まる色',
        f'export const MOON_SIZE = {n}',
        'export const MOON_LAYERS: { d: string, r: number, stops: [number, string][] }[] = [', *rows, ']', '']), encoding='utf-8', newline='\n')
    cut = image(ink).convert('RGBA')
    cut.putalpha(Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8)))
    cut.resize((720, 720), Image.LANCZOS).save(ROOT / 'app/og-moon.png', optimize=True)
