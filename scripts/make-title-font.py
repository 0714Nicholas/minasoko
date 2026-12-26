"""題字「M I N A S O K O」に使う字だけの、小さな書体を作る（app/title-font.css）。

入口の文字の書体（Shippori Mincho）は、開いてから Google Fonts より届く。題字は開いた瞬間から出すので、
届くのを待たずに同じ形で出せるよう、使う7文字と空白だけを抜き出して、最初に届く CSS の中に入れる。

Shippori Mincho: Copyright 2021 The Shippori Mincho Project Authors, SIL Open Font License 1.1

使い方：python scripts/make-title-font.py（fontTools が要る）
"""
import base64
import io
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent

font = TTFont(ROOT / 'public/fonts/ShipporiMincho-Regular.ttf')
options = subset.Options()
options.layout_features = ['kern']
options.name_IDs = [0, 1, 2, 13, 14]    # 書体の名前と、作った人・利用条件は残す
options.notdef_outline = True
cutter = subset.Subsetter(options)
cutter.populate(text='MINASOKO ')
cutter.subset(font)
font.flavor = 'woff'
out = io.BytesIO()
font.save(out)

data = base64.b64encode(out.getvalue()).decode()
(ROOT / 'app/title-font.css').write_text(f'''/* scripts/make-title-font.py が作る。手で書き換えない。
   題字の7文字だけの Shippori Mincho（Copyright 2021 The Shippori Mincho Project Authors, SIL Open Font License 1.1） */
@font-face {{
  font-family: 'Minasoko Title';
  font-weight: 400;
  font-display: block;
  src: url(data:font/woff;base64,{data}) format('woff');
}}
''', encoding='utf-8', newline='\n')
print(len(out.getvalue()), 'bytes', sorted(chr(c) for c in font.getBestCmap()))
