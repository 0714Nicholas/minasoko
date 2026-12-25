"""決めた時間を知らせる、クジラの音を作る。

使い方:
    python -I scripts/make-cue-sound.py <録音のファイル> <ffmpeg の場所>

決まり（docs/rules-draft.md「時間を決めたい人は」）:
    1. マッコウクジラの録音から 1 打を取り出し、5 分の 1 の速さにする（低く、長くなる）。
       オスが 5〜10 秒おきに打つ、低くゆっくりした音に似せたもの。その音そのものの録音ではない。
    2. 遠くから届いたように、長い響きを足す。響きは計算で作る（毎回同じになる）。
       2026-12-25 に、前の鉢の音などと聴き比べて選んだ。

入力: NOAA Fisheries「Sounds in the Ocean: Mammals」のマッコウクジラの録音
    Phma-clicks-NOAA-PAGroup-01-sperm-clip.mp3
    https://www.fisheries.noaa.gov/national/science-data/sounds-ocean-mammals

出力: public/audio/cue-1/whale.mp3（1 打ぶん。3 回鳴らすのも、大きさを決めるのも、アプリの側）
端末は /audio/ のファイルを取っておき、次からは取りに行かない（public/sw.js）。音を替えるときは、フォルダの番号を上げる。
"""

import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parent.parent / 'public' / 'audio' / 'cue-1' / 'whale.mp3'
SOURCE, FFMPEG = sys.argv[1], sys.argv[2]
R = 48000
CLICK = 0.87     # 取り出す 1 打の時刻（秒）。録音の中でいちばん強い
SLOWER = 5       # 何分の 1 の速さにするか
TAIL = 5.0       # 響きが消えるまでの秒数
HIGHEST = 3500   # 遠くの音なので、これより高い音を弱める（Hz）
WET = 1.2        # 打つ音に対する響きの大きさ
LENGTH = 6.0     # ファイルの長さ（秒）


def run(*args):
    subprocess.run([FFMPEG, '-y', '-loglevel', 'error', *map(str, args)], check=True, stdin=subprocess.DEVNULL)


def shape(x, gain):
    """gain(周波数) のとおりに、高さごとの大きさを変える"""
    n = x.shape[-1] + R
    f = np.maximum(np.fft.rfftfreq(n, 1 / R), 1)
    return np.fft.irfft(np.fft.rfft(x, n) * gain(f), n)[..., :x.shape[-1]]


def click(x):
    """まわりの雑音が残らないように、1 打だけを切り出す"""
    start = CLICK - 0.02
    x = x[int(start * R):int((start + 0.17) * R)]
    u = np.arange(len(x)) / R - 0.016
    return x * np.clip(u / 0.002, 0, 1) * np.where(u < 0.022, 1, np.exp(-(u - 0.022) / 0.012))


def far(x):
    """遠くの響きを足す。高い音ほど早く消える"""
    n = int(TAIL * 2 * R)
    t = np.arange(n) / R
    noise = np.random.default_rng(5).standard_normal((2, n))
    low = shape(noise, lambda f: 1 / np.sqrt(1 + (f / 900) ** 4))
    echo = noise * np.exp(-t * 6.9 / (TAIL * 0.45)) * 0.6 + low * np.exp(-t * 6.9 / TAIL) * 1.6
    echo *= np.minimum(1, t / 0.012)
    echo /= np.sqrt((echo ** 2).sum(1, keepdims=True))
    size = len(x) + n
    y = np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(echo, size), size) * WET
    y[:, :len(x)] += x
    return shape(y, lambda f: 1 / np.sqrt(1 + (f / HIGHEST) ** 4))


with tempfile.TemporaryDirectory() as tmp:
    wav = Path(tmp) / 'x.wav'
    run('-i', SOURCE, '-ar', R, '-ac', 1, '-c:a', 'pcm_s16le', wav)
    with wave.open(str(wav)) as w:
        recorded = np.frombuffer(w.readframes(w.getnframes()), '<i2') / 32768
    one = click(shape(recorded, lambda f: 1 / np.sqrt(1 + (400 / f) ** 6)))
    y = far(np.interp(np.arange(len(one) * SLOWER) / SLOWER, np.arange(len(one)), one))[:, :int(LENGTH * R)]
    y *= np.minimum(1, (LENGTH - np.arange(y.shape[1]) / R) / 1.0)
    y *= 0.85 / np.abs(y).max()
    with wave.open(str(wav), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(R)
        w.writeframes((y.T * 32767).astype('<i2').tobytes())
    OUT.parent.mkdir(parents=True, exist_ok=True)
    run('-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', '-map_metadata', -1, OUT)
print(f'{LENGTH} 秒、{OUT.stat().st_size / 1000:.0f} KB')
