"""GEBCO の海底の高さ（Esri ASCII）から、アプリで使う小さな高さデータを作る。

使い方:
    python -I scripts/make-seabed.py <GEBCO の .asc が入ったフォルダ>

GEBCO の公式アプリ（https://download.gebco.net）で、各海の基準点を中心に
南北 2 度・東西 2/cos(緯度) 度の範囲を、Bathymetry / ASCII で切り出したものを読む。

出力:
    public/seabed/<slug>.bin  256×256 の 8 ビット（北の行から、西から東へ）。
                              0 がいちばん深く、255 がいちばん浅い。陸は 0 m にそろえる
    lib/scene/seabedData.ts   海ごとの、いちばん深い・浅い水深（m）

GEBCO の水深は航海には使えない（GEBCO の利用条件）。ここでは景色として使うだけ。
"""

import json
import math
import re
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SIZE = 256


def slug(name: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')


def read_ports():
    text = (ROOT / 'lib' / 'scene' / 'ports.ts').read_text(encoding='utf-8')
    ports = []
    for m in re.finditer(r"\{ name: '((?:[^'\\]|\\.)+)'.*?lat: (-?[0-9.]+), lon: (-?[0-9.]+)", text):
        ports.append((m.group(1).replace("\\'", "'"), float(m.group(2)), float(m.group(3))))
    return ports


def read_asc(path: Path):
    header = {}
    with path.open('r', encoding='ascii') as f:
        for _ in range(6):
            key, value = f.readline().split()
            header[key.lower()] = float(value)
        data = np.loadtxt(f, dtype=np.float32)
    nodata = header.get('nodata_value')
    if nodata is not None:
        data[data == nodata] = np.nan
    return header, data


def resample(grid: np.ndarray, size: int) -> np.ndarray:
    """面積の平均で size×size に縮める（細かい凹凸が、縮めたときにちらつかないように）"""
    rows, cols = grid.shape
    out = np.empty((size, size), dtype=np.float64)
    r_edges = np.linspace(0, rows, size + 1)
    c_edges = np.linspace(0, cols, size + 1)
    for i in range(size):
        r0, r1 = int(r_edges[i]), max(int(r_edges[i]) + 1, int(round(r_edges[i + 1])))
        band = grid[r0:r1]
        for j in range(size):
            c0, c1 = int(c_edges[j]), max(int(c_edges[j]) + 1, int(round(c_edges[j + 1])))
            out[i, j] = np.nanmean(band[:, c0:c1])
    return out


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    files = sorted(src.rglob('*.asc'))
    if not files:
        sys.exit(f'.asc が見つからない: {src}')

    grids = []
    for path in files:
        header, data = read_asc(path)
        west = header['xllcorner']
        south = header['yllcorner']
        east = west + header['ncols'] * header['cellsize']
        north = south + header['nrows'] * header['cellsize']
        grids.append((path, (west + east) / 2, (south + north) / 2, data))

    out_dir = ROOT / 'public' / 'seabed'
    out_dir.mkdir(parents=True, exist_ok=True)
    meta = {}
    for name, lat, lon in read_ports():
        # 切り出した範囲の真ん中が、その海の基準点にいちばん近いものを使う
        path, clon, clat, data = min(grids, key=lambda g: math.hypot(g[1] - lon, g[2] - lat))
        if math.hypot(clon - lon, clat - lat) > 0.05:
            sys.exit(f'{name} の範囲が見つからない（いちばん近いのは {path.name}）')

        depth = np.minimum(resample(data, SIZE), 0.0)  # 陸は海面（0 m）にそろえる
        deepest = float(np.nanmin(depth))
        shallowest = float(np.nanmax(depth))
        span = max(shallowest - deepest, 1.0)
        values = np.nan_to_num((depth - deepest) / span * 255.0, nan=255.0)
        (out_dir / f'{slug(name)}.bin').write_bytes(np.clip(np.round(values), 0, 255).astype(np.uint8).tobytes())
        meta[name] = {'deepest': round(deepest), 'shallowest': round(shallowest)}
        print(f'{name:<20} {path.name:<50} {round(deepest):>6} m .. {round(shallowest):>5} m')

    lines = [
        '// scripts/make-seabed.py が作るファイル。手で書き換えない',
        '// 海ごとの、いちばん深い・浅い水深（m）。public/seabed/<slug>.bin の 0 と 255 にあたる',
        '// 出典：GEBCO Compilation Group (2026) GEBCO 2026 Grid (doi: 10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa)',
        'export const SEABED_DEPTHS: Record<string, { deepest: number; shallowest: number }> = {',
    ]
    for name, m in meta.items():
        lines.append(f"  {json.dumps(name)}: {{ deepest: {m['deepest']}, shallowest: {m['shallowest']} }},")
    lines.append('}')
    (ROOT / 'lib' / 'scene' / 'seabedData.ts').write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
