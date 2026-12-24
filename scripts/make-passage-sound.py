"""水に入るときと、水面に出るときの音を作る。

使い方:
    python -I scripts/make-passage-sound.py <録音が入ったフォルダ> <ffmpeg の場所>

決まり（docs/rules-draft.md「水面を通り抜けるときの音」）:
    1. ほかの場所で録られた、本物の水の音を使う（どれも CC0）。行き先の海で録ったものではない。
    2. 音色を、時間とともに変えない。鳴っている音にフィルターをかけて「こもらせる」と、加工した音に聞こえる
       （2026-12-25 に聴き比べて分かった）。水の上の音と、水の中の音を別々に用意し、
       体が水に当たる音のかげで入れ替える。
    3. 水の中の音は、低い音が強く、長く尾を引く。小さな泡の粒は足さない（「くちゅくちゅ」と聞こえる）。

入力: Freesound の録音。ファイル名は番号で始まる（例 637823_612689-hq.mp3）。
    637823  https://freesound.org/people/kyles/sounds/637823/        プールに体から飛び込む
    529794  https://freesound.org/people/bruno.auzet/sounds/529794/  5 m の台から飛び込む
    260131  https://freesound.org/people/SpliceSound/sounds/260131/  桟橋から飛び込む
    761566  https://freesound.org/people/stuniverso/sounds/761566/   水の中から水面へ出る
    637948  https://freesound.org/people/kyles/sounds/637948/        プールから上がり、水が流れ落ちる
    547222  https://freesound.org/people/tawix/sounds/547222/        穏やかな波
    867645  https://freesound.org/people/bassimat/sounds/867645/     嵐の日の波

出力: public/audio/passage-1/*.mp3
    dive   水に入る 0.2 秒前から始まる
    rise   水面を抜ける 4.5 秒前から始まる
    swell  水に入る 1.95 秒前から始まる、ひとつ大きな波
    calm, rough  水の上で聞く、穏やかな波と荒れた波
端末は /audio/ のファイルを取っておき、次からは取りに行かない（public/sw.js）。音を替えるときは、フォルダの番号を上げる。
"""

import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'audio' / 'passage-1'
SOURCE, FFMPEG = Path(sys.argv[1]), sys.argv[2]
R = 48000


def run(*args):
    subprocess.run([FFMPEG, '-y', '-loglevel', 'error', *map(str, args)], check=True, stdin=subprocess.DEVNULL)


def read(path):
    with wave.open(str(path)) as w:
        return np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, 2) / 32768


def write(path, x):
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(R)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype('<i2').tobytes())


sources = {}


def source(number):
    if number not in sources:
        found = next(SOURCE.glob(f'{number}_*'))
        with tempfile.TemporaryDirectory() as tmp:
            run('-i', found, '-ar', R, '-ac', 2, '-c:a', 'pcm_s16le', Path(tmp) / 'x.wav')
            sources[number] = read(Path(tmp) / 'x.wav')
    return sources[number]


# ---- 道具。どれも、時間とともに音色を変えない

def tone(x, low=0, high=0, low_order=2, high_order=2):
    """low より低い音と、high より高い音を、ゆるやかに落とす"""
    f = np.maximum(np.fft.rfftfreq(len(x), 1 / R), 1e-3)
    h = np.ones_like(f)
    if low:
        h /= np.sqrt(1 + (low / f) ** (2 * low_order))
    if high:
        h /= np.sqrt(1 + (f / high) ** (2 * high_order))
    return np.fft.irfft(np.fft.rfft(x, axis=0) * h[:, None], len(x), axis=0)


def slow(x, rate):
    """rate 倍の速さで鳴らす。遅くすると低くなり、水のかたまりが大きく聞こえる"""
    if rate == 1:
        return x
    n = len(x)
    size, up = n + n // 8, 4
    spectrum = np.fft.rfft(x, size, axis=0)
    wide = np.zeros((size * up // 2 + 1, 2), complex)
    wide[:len(spectrum)] = spectrum
    y = np.fft.irfft(wide, size * up, axis=0) * up
    t = np.arange(0, (n - 1) / rate) * rate * up
    i = t.astype(int)
    f = (t - i)[:, None]
    return y[i] * (1 - f) + y[i + 1] * f


def cut(number, start, end, rate=1, fade_in=0.005, fade_out=0.05):
    x = slow(source(number)[int(start * R):int(end * R)].copy(), rate)
    i, o = max(1, int(fade_in * R)), max(1, int(fade_out * R))
    x[:i] *= (0.5 - 0.5 * np.cos(np.pi * np.arange(i) / i))[:, None]
    x[-o:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(o) / o))[:, None]
    return x


def push(x, level, start, end, ceiling):
    """start..end 秒の平均の大きさが level（dB）になるまで大きくし、とがった山だけを丸める"""
    part, gain = slice(int(start * R), int(end * R)), 1.0
    for _ in range(24):
        now = 10 * np.log10(((ceiling * np.tanh(x * gain / ceiling))[part] ** 2).mean() + 1e-12)
        gain *= 10 ** (np.clip(level - now, -6, 6) / 20 * 0.8)
    return ceiling * np.tanh(x * gain / ceiling)


def limit(x, ceiling, release=0.03):
    """山が ceiling を超えるところだけ、すばやく小さくする"""
    hold = int(0.0025 * R)
    peak = np.lib.stride_tricks.sliding_window_view(np.pad(np.abs(x).max(1), hold), 2 * hold + 1).max(1)
    cut_db = -20 * np.log10(np.minimum(1, ceiling / np.maximum(peak, 1e-6)))
    step = 48
    blocks = np.pad(cut_db, (0, -len(cut_db) % step)).reshape(-1, step).max(1)
    decay, value, eased = np.exp(-step / R / release), 0.0, np.zeros(len(blocks))
    for i, b in enumerate(blocks):
        value = max(b, value * decay)
        eased[i] = value
    db = np.interp(np.arange(len(x)), np.arange(len(blocks)) * step + step / 2, eased)
    w = np.hanning(int(0.006 * R) | 1)
    db = np.convolve(np.pad(db, len(w) // 2, mode='edge'), w / w.sum(), 'valid')
    y = x * 10 ** (-db / 20)[:, None]
    over, room = np.abs(y) - ceiling, 1 - ceiling
    return np.where(over > 0, np.sign(y) * (ceiling + room * np.tanh(over / room)), y)


def tail(x, seconds, high, seed=3):
    """余韻。低い音だけの、長く消えていく響き"""
    n = int(seconds * 1.2 * R)
    t = np.arange(n) / R
    h = np.random.default_rng(seed).standard_normal((n, 2))
    h *= (np.exp(-6.9 * t / seconds) * np.minimum(1, t / 0.03))[:, None]
    h = tone(h, 90, high)
    h /= np.sqrt((h ** 2).sum(0))
    size = len(x) + n
    y = np.fft.irfft(np.fft.rfft(x, size, axis=0) * np.fft.rfft(h, size, axis=0), size, axis=0)
    return np.concatenate([np.zeros((int(0.05 * R), 2)), y])[:len(x)]


def underwater(seconds, order):
    """水の中の響き。761566 の、水面へ出る前のところを、向きと速さを変えながらつなぐ"""
    out = np.zeros((int((seconds + 2) * R), 2))
    at, join = 0, int(0.22 * R)
    for k, (rate, forward) in enumerate(order):
        x = source('761566')[int((0.05 if forward else 0.08) * R):int((1.42 if forward else 1.40) * R)]
        x = slow((x if forward else x[::-1, ::-1]).copy(), rate)
        first = join if k else int(0.02 * R)
        w = np.ones(len(x))
        w[:first] = np.sin(np.linspace(0, np.pi / 2, first))
        w[-join:] = np.cos(np.linspace(0, np.pi / 2, join))
        n = min(len(x), len(out) - at)
        out[at:at + n] += (x * w[:, None])[:n]
        at += len(x) - join
        if at > seconds * R:
            break
    return out[:int(seconds * R)]


class Strip:
    """0 秒を水面として、start..end 秒の帯に音を置いていく"""

    def __init__(self, start, end):
        self.start = start
        self.x = np.zeros((int(round((end - start) * R)), 2))
        self.t = np.arange(len(self.x)) / R + start

    def put(self, x, at):
        i = int(round((at - self.start) * R))
        x, i = x[max(0, -i):], max(0, i)
        n = min(len(x), len(self.x) - i)
        self.x[i:i + n] += x[:n]

    def shape(self, *points):
        """大きさ（秒, dB）の折れ線"""
        self.x *= 10 ** (np.interp(self.t, [p[0] for p in points], [p[1] for p in points]) / 20)[:, None]


# ---- 潜る：「ざっ」（触れる、体が当たる）→「ぶーん」（水の中の低い響き）

def dive():
    start, end = -0.2, 7.8
    hit = Strip(start, end)
    hit.put(push(cut('637823', 0.575, 0.80, 1, 0.003, 0.10), -17, 0.02, 0.10, 0.5), -0.115)
    hit.put(push(tone(cut('637823', 0.930, 2.9, 1, 0.008, 0.4), 160), -14.6, 0.02, 0.17, 0.7), 0.030)
    hit.put(push(tone(cut('529794', 0.160, 0.46, 1, 0.006, 0.12), 140), -15.5, 0.02, 0.12, 0.6), 0.022)
    hit.shape((0, 0), (0.14, 0), (0.36, -8), (0.75, -17), (1.3, -31), (2, -50), (end, -90))

    under = Strip(start, end)
    under.put(tone(underwater(7.6, [(1, True), (0.93, False), (0.87, True), (0.82, False), (0.78, True), (0.74, False)]), 120, 0, 1) * 3.0, 0.02)
    under.put(tone(cut('260131', 1.735, 2.75, 0.85, 0.01, 0.4), 110, 1200) * 1.55, 0.022)
    under.put(tone(cut('637823', 0.93, 2.4, 0.5, 0.03, 0.8), 110, 1200) * 2.75, 0.05)
    under.put(tone(cut('529794', 0.17, 0.72, 0.62, 0.02, 0.3), 45, 500) * 0.75, 0.03)
    under.shape((-0.05, -90), (-0.01, -60), (0.03, -12), (0.12, -5), (0.34, -2), (0.6, -3.5), (1.1, -7.5), (2.1, -14.5), (3.6, -24), (6, -38), (7.4, -60), (end, -90))

    dry = limit(hit.x + under.x, 0.70)
    out = Strip(start, end)
    out.x = dry + tail(tone(dry, 130, 900), 3.6, 800) * 0.36
    out.shape((start, 0), (6.4, 0), (7.6, -50), (end, -90))
    return limit(out.x, 0.76)


# ---- 浮上：水の中の響きが近づく →「ざばっ」と抜ける → 水が流れ落ちる

def rise():
    start, end = -4.5, 3.5
    far = Strip(start, end)
    far.put(underwater(3.0, [(0.86, False), (0.93, True), (1, False)]) * 1.6, start)
    far.shape((start, -40), (-3.4, -20), (-2, -7), (-1.75, -6), (-1.45, -40), (end, -90))
    # この録音は、水の中から水面へ出るまでがひと続きになっている（1.93 秒で抜ける）
    out = Strip(start, end)
    out.put(cut('761566', 0.02, 3.5, 1, 0.35, 0.5) * 1.75, -1.91)
    out.shape((start, 0), (-1.9, -6), (-0.35, 0), (-0.05, 0), (0.05, 2), (0.2, 1), (0.5, -5), (1.2, -14), (2.2, -34), (end, -90))
    splash = Strip(start, end)
    splash.put(push(cut('637823', 0.930, 2.6, 1, 0.008, 0.5), -19.5, 0.02, 0.17, 0.5), -0.015)
    splash.shape((start, 0), (0.18, 0), (0.45, -7), (1, -16), (2, -34), (end, -90))
    run_off = Strip(start, end)
    run_off.put(tone(cut('637948', 1.70, 4.2, 1, 0.03, 0.4), 150) * 4.0, 0.02)
    x = far.x + out.x + splash.x + run_off.x
    wet = Strip(start, end)
    wet.x = x.copy()
    wet.shape((start, 0), (-0.1, 0), (0.1, -14), (end, -14))
    x += tail(tone(wet.x, 120, 900), 2.6, 800) * 0.25
    x[-int(0.3 * R):] *= np.linspace(1, 0, int(0.3 * R))[:, None]
    return limit(x, 0.66)


# ---- 水の上の波

def loudness(x, seconds):
    """耳で感じる大きさ（dB、A特性）の移り変わり"""
    f = np.maximum(np.fft.rfftfreq(len(x), 1 / R), 1)
    ear = 1.2589 * 12194 ** 2 * f ** 4 / ((f ** 2 + 20.6 ** 2) * np.sqrt((f ** 2 + 107.7 ** 2) * (f ** 2 + 737.9 ** 2)) * (f ** 2 + 12194 ** 2))
    power = (np.fft.irfft(np.fft.rfft(x, axis=0) * ear[:, None], len(x), axis=0) ** 2).mean(1)
    n = int(seconds * R)
    w = np.hanning(n | 1)
    size = len(power) + len(w) - 1
    smooth = np.fft.irfft(np.fft.rfft(np.pad(power, n // 2, mode='reflect')[:size], size * 2) * np.fft.rfft(w / w.sum(), size * 2), size * 2)
    return 10 * np.log10(np.maximum(smooth[len(w) - 1:len(w) - 1 + len(x)], 1e-9))


def steady(left, right, level=-25):
    """寄せては返す波。どこから鳴らしても大きさがそろうように、大きさの差を 4 割に縮める"""
    x = tone(np.stack([left, right], 1), 60)
    now = loudness(x, 1.2)
    x *= 10 ** ((level - now + 0.4 * (now - now.mean())) / 20)[:, None]
    # しずくの「ぽちゃっ」という鋭い音は、まわりの波の大きさに合わせて抑える
    x = limit(x / 0.3, 0.8, 0.01) * 0.3
    n = int(0.6 * R)
    ramp = np.linspace(0, 1, n)[:, None]
    x[:n] *= ramp
    x[-n:] *= ramp[::-1]
    return x


def calm():
    # 1 つのマイクの録音なので、左右で違うところを鳴らして広げる。14 秒より前は、しずくの音が目立つので使わない
    x = source('547222')[:, 0]
    return steady(x[14 * R:36 * R], x[int(28.8 * R):int(50.8 * R)])


def rough():
    x = source('867645')[100 * R:122 * R]
    return steady(x[:, 0], x[:, 1])


def swell():
    # 216.1 秒でいちばん高くなる波を、少し遅く鳴らす
    s = Strip(-1.95, 0.2)
    x = tone(cut('867645', 216.1 - 1.95 * 0.85, 216.4, 0.85, 0.3, 0.02), 60)
    s.put(x / np.abs(x).max() * 0.85, -1.95)
    level = np.interp(s.t, [-1.95, -0.45, 0, 0.04, 0.16], [0, 0.2, 0.42, 0.38, 0])
    return s.x * level[:, None]


OUT.mkdir(parents=True, exist_ok=True)
for name, make in (('dive', dive), ('rise', rise), ('swell', swell), ('calm', calm), ('rough', rough)):
    x = make()
    with tempfile.TemporaryDirectory() as tmp:
        write(Path(tmp) / 'x.wav', x)
        run('-i', Path(tmp) / 'x.wav', '-c:a', 'libmp3lame', '-b:a', '160k', '-map_metadata', -1, OUT / f'{name}.mp3')
    print(f'{name}: {len(x) / R:.2f} 秒、山 {np.abs(x).max():.2f}、{(OUT / f"{name}.mp3").stat().st_size / 1000:.0f} KB')
