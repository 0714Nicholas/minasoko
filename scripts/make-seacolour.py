"""潜る点の候補ごとに、その海の「月ごとの、ふだんの色」を作る。

使い方:
    python -I scripts/make-seacolour.py <occci-<slug>.nc が入ったフォルダ>
    作り直すのは、.nc がフォルダにある海だけ。ない海は、いまのファイルをそのまま使う（新しい海を足すときに、
    全部の海の .nc をそろえなくてよいように）。先に scripts/make-offshore.py で、候補点を作っておく。

決まり（docs/rules-draft.md「青」）:
    1. 人工衛星で測った、海から出てくる光の割合（Rrs、6 つの波長）と、植物プランクトンの量（クロロフィル）を使う。
    2. 月ごとに、2016〜2025 年の 10 年の平均にする（雲で測れない月があっても、穴になりにくい）。
       Rrs はふつうの平均、クロロフィルは対数の平均（幾何平均）。
    3. 候補点の値は、その月に値のある、いちばん近い格子の点（0.25 度ごと）のもの。
    4. その海のどこにも値のない月（極夜や氷）は、値のある、いちばん近い月のものを使う。

入力:
    ESA Ocean Colour CCI, Version 6.0（月ごと、4 km）。NOAA CoastWatch の ERDDAP
    （https://coastwatch.pfeg.noaa.gov/erddap/griddap/pmlEsaCCI60OceanColorMonthly）から、
    海ごとに、候補点のまわり（0.25 度の余白）を 0.25 度ごと（6 つおき）に、2016-01〜2025-12 の
    Rrs_412, Rrs_443, Rrs_490, Rrs_510, Rrs_560, Rrs_665, chlor_a を .nc で切り出したもの。
    出典：Ocean Colour Climate Change Initiative dataset, Version 6.0, European Space Agency,
    available online at https://climate.esa.int/en/projects/ocean-colour/

出力:
    public/seacolour/<slug>.bin  候補点の順に、1 点 168 バイト。
        12 か月（1 月から）× 7 つの値（Rrs_412, 443, 490, 510, 560, 665, クロロフィル）の 16 ビット（リトルエンディアン）。
        Rrs は 100 万倍した値（sr⁻¹）、クロロフィルは 1,000 倍した値（mg/m³）。
"""

import datetime
import json
import re
import sys
from pathlib import Path

import numpy as np
from scipy.io import netcdf_file

ROOT = Path(__file__).resolve().parent.parent
BANDS = ['Rrs_412', 'Rrs_443', 'Rrs_490', 'Rrs_510', 'Rrs_560', 'Rrs_665']
RECORD_BYTES = 12 * 7 * 2  # 1 点の大きさ（12 か月 × 7 つの値 × 16 ビット）


def slug(name: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')


def read_seas():
    text = (ROOT / 'lib' / 'scene' / 'offshoreData.ts').read_text(encoding='utf-8')
    seas = []
    for m in re.finditer(r'  "([^"]+)": \{\n.*?points: (\[[^\]]*\])', text, re.S):
        pts = json.loads(m.group(2))
        seas.append((m.group(1), np.array(pts[0::2]), np.array(pts[1::2])))
    return seas


def read_nc(path: Path):
    f = netcdf_file(str(path), 'r', mmap=False)
    months = np.array([datetime.datetime.fromtimestamp(t, datetime.timezone.utc).month for t in f.variables['time'][:]])
    lat = f.variables['latitude'][:].astype(float)
    lon = f.variables['longitude'][:].astype(float)
    data = {}
    for name in BANDS + ['chlor_a']:
        v = f.variables[name][:].astype(float)
        v[(v > 1e30) | ~np.isfinite(v)] = np.nan
        data[name] = v
    f.close()
    return months, lat, lon, data


def climatology(months, data):
    """月ごとの 10 年平均。返すのは [12, 7, 緯度, 経度]（値のない所は nan）"""
    out = None
    for m in range(1, 13):
        sel = months == m
        layers = []
        with np.errstate(all='ignore'):
            for name in BANDS:
                layers.append(np.nanmean(data[name][sel], axis=0))
            chl = data['chlor_a'][sel]
            chl[chl <= 0] = np.nan
            layers.append(np.exp(np.nanmean(np.log(chl), axis=0)))
        stack = np.stack(layers)
        out = stack[None] if out is None else np.concatenate([out, stack[None]])
    return out


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    out_dir = ROOT / 'public' / 'seacolour'
    out_dir.mkdir(parents=True, exist_ok=True)
    seas = read_seas()

    # 途中で止まって半端にならないように、足りないものがないかを、先に全部の海で確かめる
    kept, missing = [], []
    for name, plat, _ in seas:
        if (src / f'occci-{slug(name)}.nc').exists():
            continue
        old = out_dir / f'{slug(name)}.bin'
        same_points = old.exists() and old.stat().st_size == len(plat) * RECORD_BYTES
        (kept if same_points else missing).append(slug(name))
    if missing:
        sys.exit(f'.nc がなく、いまのファイルも使えない海がある: {", ".join(missing)}')
    # もう行かない海のファイルを消す
    names = {slug(name) for name, _, _ in seas}
    for old in out_dir.glob('*.bin'):
        if old.stem not in names:
            old.unlink()

    for name, plat, plon in seas:
        if slug(name) in kept:
            continue
        months, lat, lon, data = read_nc(src / f'occci-{slug(name)}.nc')
        clim = climatology(months, data)
        # 値があるとみなすのは、短い 5 つの波長の Rrs とクロロフィルがそろっている所（665 nm は 0 に近く、抜けやすい）
        valid = np.isfinite(clim[:, :5]).all(axis=1) & np.isfinite(clim[:, 6])  # [12, 緯度, 経度]
        glat, glon = np.meshgrid(lat, lon, indexing='ij')
        has_month = valid.any(axis=(1, 2))
        if not has_month.any():
            sys.exit(f'{name} に、値のある月がない')
        records = np.zeros((len(plat), 12, 7), dtype='<u2')
        borrowed = []
        far = 0.0
        for m in range(12):
            # その海のどこにも値のない月は、値のある、いちばん近い月を使う（12 月と 1 月はとなり）
            src_m = m
            if not has_month[m]:
                order = sorted(range(12), key=lambda k: (min(abs(k - m), 12 - abs(k - m)), k))
                src_m = next(k for k in order if has_month[k])
                borrowed.append(f'{m + 1}→{src_m + 1}')
            ok = valid[src_m]
            vlat, vlon = glat[ok], glon[ok]
            vals = clim[src_m][:, ok]  # [7, n]
            for i, (la, lo) in enumerate(zip(plat, plon)):
                # 近さは、経度の幅を緯度で縮めて比べる
                d = (vlat - la) ** 2 + ((vlon - lo) * np.cos(np.radians(la))) ** 2
                j = int(np.argmin(d))
                far = max(far, float(np.sqrt(d[j])) * 111)
                v = vals[:, j]
                rrs = np.clip(np.nan_to_num(v[:6], nan=0.0), 0, 0.065) * 1e6
                chl = np.clip(v[6], 0, 65.5) * 1000
                records[i, m, :6] = np.round(rrs)
                records[i, m, 6] = np.round(chl)
        (out_dir / f'{slug(name)}.bin').write_bytes(records.tobytes())
        chl_all = records[:, :, 6] / 1000
        print(f'{name:<20} {len(plat):>4} points  chl {chl_all.min():6.3f}..{chl_all.max():6.3f} mg/m3 '
              f'(median {np.median(chl_all):.3f})  farthest {far:4.0f} km  months borrowed: {", ".join(borrowed) or "none"}')
    print(f'そのまま使う海: {len(kept)}')


if __name__ == '__main__':
    main()
