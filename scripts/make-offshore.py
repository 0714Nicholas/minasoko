"""目印の港の沖にある公海から、潜る点の候補と、その海底の高さデータを作る。

使い方:
    python -I scripts/make-offshore.py <High_Seas_v2.gpkg> <GEBCO の .asc が入ったフォルダ>

決まり（docs/rules-draft.md「海の決め方」）:
    1. 港ごとに、いちばん近い公海の点（公海の境界の頂点で、港からいちばん近いもの）を探す。
    2. その点から半径 300 km の中で、公海の中にある点を、0.25 度ごとの格子で拾う。
       これが、その海で潜る点の候補。どの点で潜るかは、潜る時刻の月で決まる（lib/schedule/moonSea.ts）。

入力:
    公海: Flanders Marine Institute (2024). Maritime Boundaries Geodatabase: High Seas, version 2.
          https://www.marineregions.org/ (doi: 10.14284/696, CC BY 4.0)
    海底: GEBCO 2026 Grid を GEBCO の公式アプリ（https://download.gebco.net）で、
          候補点のまわり（南北・東西とも候補点の端から 0.15 度の余白）を Bathymetry / ASCII で切り出したもの。

出力:
    lib/scene/offshoreData.ts 海ごとの、いちばん近い公海の点、候補点とその水深と海底の傾き、海底データの範囲
    （海底は、真下の深さだけを音で知るので、まわりの海底の形は作らない。docs/rules-draft.md「海底（音で知る）」）

公海のデータには法的な効力がない。GEBCO の水深は航海には使えない。ここでは、決まりと景色に使うだけ。
"""

import json
import re
import sqlite3
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SIZE = 384
RADIUS_KM = 300
STEP_DEG = 0.25
EARTH_KM = 6371


def read_ports():
    text = (ROOT / 'lib' / 'scene' / 'ports.ts').read_text(encoding='utf-8')
    ports = []
    for m in re.finditer(r"\{ name: '((?:[^'\\]|\\.)+)'.*?lat: (-?[0-9.]+), lon: (-?[0-9.]+)", text):
        ports.append((m.group(1).replace("\\'", "'"), float(m.group(2)), float(m.group(3))))
    return ports


def read_rings(path: Path):
    """GeoPackage（SQLite + WKB）の公海の多角形を、標準ライブラリと numpy だけで読む"""
    con = sqlite3.connect(f'file:{path}?mode=ro', uri=True)
    blob = con.execute('select geom from High_Seas_v2').fetchone()[0]
    flags = blob[3]
    envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 7]
    buf = memoryview(blob)[8 + envelope:]
    rings = []
    pos = 0

    def u32(le):
        nonlocal pos
        value = struct.unpack_from('<I' if le else '>I', buf, pos)[0]
        pos += 4
        return value

    def geometry():
        nonlocal pos
        le = buf[pos] == 1
        pos += 1
        kind = u32(le) % 1000
        if kind == 3:  # Polygon
            for _ in range(u32(le)):
                n = u32(le)
                ring = np.frombuffer(buf, dtype='<f8' if le else '>f8', count=2 * n, offset=pos).reshape(n, 2)
                pos += 16 * n
                rings.append(np.array(ring))
        elif kind == 6:  # MultiPolygon
            for _ in range(u32(le)):
                geometry()
        else:
            raise ValueError(f'unexpected geometry type {kind}')

    geometry()
    return rings


def inside(rings, lon, lat):
    """偶奇規則で、点が公海の中にあるか"""
    lon = np.asarray(lon, float)
    lat = np.asarray(lat, float)
    result = np.zeros(lon.shape, bool)
    for r in rings:
        x0, y0, x1, y1 = r[:-1, 0], r[:-1, 1], r[1:, 0], r[1:, 1]
        sel = (lon >= r[:, 0].min()) & (lon <= r[:, 0].max()) & (lat >= r[:, 1].min()) & (lat <= r[:, 1].max())
        if not sel.any():
            continue
        px, py = lon[sel][:, None], lat[sel][:, None]
        crosses = (y0 > py) != (y1 > py)
        xi = x0 + (py - y0) * (x1 - x0) / np.where(y1 == y0, 1e-12, y1 - y0)
        result[sel] ^= (np.sum(crosses & (px < xi), axis=1) % 2).astype(bool)
    return result


def gc_km(lat1, lon1, lat2, lon2):
    p1, p2 = np.radians(lat1), np.radians(lat2)
    dl = np.radians(lon2 - lon1)
    return EARTH_KM * np.arccos(np.clip(np.sin(p1) * np.sin(p2) + np.cos(p1) * np.cos(p2) * np.cos(dl), -1, 1))


def candidates(rings, vertices, lat, lon):
    k = int(np.argmin(gc_km(lat, lon, vertices[:, 1], vertices[:, 0])))
    hs_lat, hs_lon = float(vertices[k, 1]), float(vertices[k, 0])
    c = max(0.15, np.cos(np.radians(hs_lat)))
    gy, gx = np.meshgrid(
        np.arange(hs_lat - RADIUS_KM / 111, hs_lat + RADIUS_KM / 111, STEP_DEG),
        np.arange(hs_lon - RADIUS_KM / 111 / c, hs_lon + RADIUS_KM / 111 / c, STEP_DEG / c),
        indexing='ij',
    )
    gy, gx = gy.ravel(), ((gx.ravel() + 180) % 360) - 180
    ok = (np.abs(gy) < 89) & (gc_km(hs_lat, hs_lon, gy, gx) <= RADIUS_KM)
    gy, gx = gy[ok], gx[ok]
    keep = inside(rings, gx, gy)
    # いちばん近い公海の点そのものも候補に入れる（ひとりで潜るときは、この点に潜る）
    return (hs_lat, hs_lon), np.append(gy[keep], hs_lat), np.append(gx[keep], hs_lon)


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
    west, south = header['xllcorner'], header['yllcorner']
    box = {
        'north': south + header['nrows'] * header['cellsize'],
        'south': south,
        'west': west,
        'east': west + header['ncols'] * header['cellsize'],
    }
    return box, data


def resample(grid: np.ndarray, size: int) -> np.ndarray:
    """面積の平均で size×size に縮める"""
    rows, cols = grid.shape
    r = np.linspace(0, rows, size + 1).round().astype(int)
    c = np.linspace(0, cols, size + 1).round().astype(int)
    r1, c1 = np.maximum(r[1:], r[:-1] + 1), np.maximum(c[1:], c[:-1] + 1)
    # 区間の合計を、累積和の表から引き算で出す（欠けている値は数えない）
    valid = ~np.isnan(grid)
    total = np.pad(np.cumsum(np.cumsum(np.where(valid, grid, 0.0), 0), 1), ((1, 0), (1, 0)))
    count = np.pad(np.cumsum(np.cumsum(valid, 0), 1), ((1, 0), (1, 0)))

    def box_sum(t):
        return t[r1][:, c1] - t[r[:-1]][:, c1] - t[r1][:, c[:-1]] + t[r[:-1]][:, c[:-1]]

    n = box_sum(count)
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(n > 0, box_sum(total) / n, np.nan)


def bilinear(data, box, lat, lon):
    """縮める前のデータを、緯度・経度で双線形に読む（格子の中心どうしのあいだ）。範囲の外と欠けは nan"""
    rows, cols = data.shape
    fy = (box['north'] - lat) / (box['north'] - box['south']) * rows - 0.5
    fx = (lon - box['west']) / (box['east'] - box['west']) * cols - 0.5
    y0, x0 = np.floor(fy).astype(int), np.floor(fx).astype(int)
    wy, wx = fy - y0, fx - x0
    out = np.full(lat.shape, np.nan)
    ok = (y0 >= 0) & (x0 >= 0) & (y0 + 1 < rows) & (x0 + 1 < cols)
    y0, x0, wy, wx = y0[ok], x0[ok], wy[ok], wx[ok]
    out[ok] = (data[y0, x0] * (1 - wy) * (1 - wx) + data[y0, x0 + 1] * (1 - wy) * wx
               + data[y0 + 1, x0] * wy * (1 - wx) + data[y0 + 1, x0 + 1] * wy * wx)
    return out


SLOPE_M = 500  # 海底の傾きを測る、候補点から東西・南北それぞれの距離（m）。GEBCO の格子（約 460 m）と同じくらい


def seabed_slopes(data, box, plat, plon):
    """候補点ごとの海底の傾き [東へ, 北へ]：その向きへ 1 m 進むと、何 m 深くなるか（東西・南北に ±SLOPE_M 離れた所の水深の差から）"""
    km = SLOPE_M / 1000
    dlat = km / 111.32
    dlon = km / (111.32 * np.maximum(0.05, np.cos(np.radians(plat))))
    depth = lambda la, lo: -bilinear(data, box, la, lo)
    east = (depth(plat, plon + dlon) - depth(plat, plon - dlon)) / (2 * SLOPE_M)
    north = (depth(plat + dlat, plon) - depth(plat - dlat, plon)) / (2 * SLOPE_M)
    return np.nan_to_num(east), np.nan_to_num(north)


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    rings = read_rings(Path(sys.argv[1]))
    vertices = np.concatenate([r for r in rings])
    grids = [read_asc(p) for p in sorted(Path(sys.argv[2]).rglob('*.asc'))]
    if not grids:
        sys.exit(f'.asc が見つからない: {sys.argv[2]}')

    seas = []
    for name, lat, lon in read_ports():
        (hs_lat, hs_lon), plat, plon = candidates(rings, vertices, lat, lon)
        # 候補点をすべて含む切り出しを使う
        fits = [g for g in grids if g[0]['south'] <= plat.min() and plat.max() <= g[0]['north']
                and g[0]['west'] <= plon.min() and plon.max() <= g[0]['east']]
        if not fits:
            sys.exit(f'{name} の候補点を含む海底データがない')
        box, data = min(fits, key=lambda g: (g[0]['north'] - g[0]['south']) * (g[0]['east'] - g[0]['west']))
        # 候補点の水深は、縮める前のデータの、その点を含む格子の値（m、正の数）
        rows, cols = data.shape
        r = np.clip(((box['north'] - plat) / (box['north'] - box['south']) * rows).astype(int), 0, rows - 1)
        c = np.clip(((plon - box['west']) / (box['east'] - box['west']) * cols).astype(int), 0, cols - 1)
        point_depth = np.round(-data[r, c]).astype(int)
        if (point_depth <= 0).any():
            sys.exit(f'{name} の候補点に、海でない所がある')
        east, north = seabed_slopes(data, box, plat, plon)
        seas.append({
            'name': name,
            'nearest': [round(hs_lat, 3), round(hs_lon, 3)],
            'box': {k: round(v, 4) for k, v in box.items()},
            'points': [v for pair in zip(np.round(plat, 3).tolist(), np.round(plon, 3).tolist()) for v in pair],
            'depths': point_depth.tolist(),
            'slopes': [round(float(v), 4) for pair in zip(east, north) for v in pair],
        })
        print(f'{name:<20} {len(plat):>4} points  nearest high seas {gc_km(lat, lon, hs_lat, hs_lon):5.0f} km  '
              f'points {point_depth.min():>5}..{point_depth.max():>5} m  '
              f'slope max {np.degrees(np.arctan(np.hypot(east, north))).max():4.1f}°')

    lines = [
        '// scripts/make-offshore.py が作るファイル。手で書き換えない',
        '// 目印の港ごとの、沖の公海で潜る点の候補（緯度・経度を交互に並べたもの）と、海底データ（GEBCO）を切り出した範囲。',
        '// 公海：Flanders Marine Institute (2024). Maritime Boundaries Geodatabase: High Seas, version 2. doi: 10.14284/696（CC BY 4.0）',
        '// 海底：GEBCO Compilation Group (2026) GEBCO 2026 Grid (doi: 10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa)',
        '',
        'export type OffshoreSea = {',
        '  /** 港からいちばん近い公海の点 [緯度, 経度] */',
        '  nearest: [number, number]',
        '  /** 海底データ（GEBCO）を切り出した範囲（度） */',
        '  box: { north: number; south: number; west: number; east: number }',
        '  /** 潜る点の候補。[緯度, 経度, 緯度, 経度, …] */',
        '  points: number[]',
        '  /** 候補点の水深（m）。points と同じ順 */',
        '  depths: number[]',
        '  /** 候補点の海底の傾き。[東へ, 北へ, 東へ, 北へ, …]（その向きへ 1 m 進むと何 m 深くなるか） */',
        '  slopes: number[]',
        '}',
        '',
        f'export const SEABED_SIZE = {SIZE}',
        '',
        'export const OFFSHORE: Record<string, OffshoreSea> = {',
    ]
    for s in seas:
        lines.append(f"  {json.dumps(s['name'])}: {{")
        lines.append(f"    nearest: {json.dumps(s['nearest'])},")
        b = s['box']
        lines.append(f"    box: {{ north: {b['north']}, south: {b['south']}, west: {b['west']}, east: {b['east']} }},")
        lines.append(f"    points: {json.dumps(s['points'], separators=(',', ':'))},")
        lines.append(f"    depths: {json.dumps(s['depths'], separators=(',', ':'))},")
        lines.append(f"    slopes: {json.dumps(s['slopes'], separators=(',', ':'))},")
        lines.append('  },')
    lines.append('}')
    (ROOT / 'lib' / 'scene' / 'offshoreData.ts').write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
