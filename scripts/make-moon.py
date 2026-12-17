"""月の表側の明るさの地図（public/moon/nearside.png）を作る。

元のデータ：NASA Scientific Visualization Studio「CGI Moon Kit」（ID 4720）の
lroc_color_2k.jpg（2025年版、2048×1024、経度 0° が真ん中の正距円筒図）。
LRO の広角カメラ（LROC WAC）の Hapke 正規化モザイクから作られたもの。

作るもの：地球から見た月の表側（経度 0°・緯度 0° が真ん中）の正射図。北が上、東（危難の海の側）が右。
- 色は使わず、明るさ（輝度、線形）だけを使う。円盤の中の平均を 0.5 にする（シェーダーで 2 倍して、平均 1 の割合として使う）
- 128×128、円の外は 0
- 月の首振り（秤動）は入れない

使い方：python -I scripts/make-moon.py <lroc_color_2k.jpg のパス>
"""
import math
import sys

from PIL import Image

N = 128
SS = 4  # 1 画素あたり 4×4 点で平均する


def srgb_to_linear(c: float) -> float:
    c /= 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def main(src: str) -> None:
    img = Image.open(src).convert('RGB')
    w, h = img.size
    px = img.load()
    lut = [srgb_to_linear(i) for i in range(256)]
    values = [[0.0] * N for _ in range(N)]
    inside = [[False] * N for _ in range(N)]
    for j in range(N):
        for i in range(N):
            total, count = 0.0, 0
            for sj in range(SS):
                for si in range(SS):
                    x = (i + (si + 0.5) / SS) / N * 2 - 1
                    y = 1 - (j + (sj + 0.5) / SS) / N * 2
                    r2 = x * x + y * y
                    if r2 > 1:
                        continue
                    z = math.sqrt(1 - r2)
                    lat = math.asin(y)
                    lon = math.atan2(x, z)
                    u = min(w - 1, int((math.degrees(lon) + 180) / 360 * w))
                    v = min(h - 1, int((90 - math.degrees(lat)) / 180 * h))
                    r, g, b = px[u, v]
                    total += 0.2126 * lut[r] + 0.7152 * lut[g] + 0.0722 * lut[b]
                    count += 1
            if count:
                values[j][i] = total / count
                inside[j][i] = count == SS * SS
    cells = [values[j][i] for j in range(N) for i in range(N) if inside[j][i]]
    mean = sum(cells) / len(cells)
    out = Image.new('L', (N, N))
    op = out.load()
    for j in range(N):
        for i in range(N):
            op[i, j] = max(0, min(255, round(values[j][i] / mean * 0.5 * 255)))
    out.save('public/moon/nearside.png', optimize=True)
    lo, hi = min(cells) / mean, max(cells) / mean
    print(f'mean linear luminance {mean:.4f}, ratio range {lo:.2f}..{hi:.2f}')


if __name__ == '__main__':
    main(sys.argv[1])
