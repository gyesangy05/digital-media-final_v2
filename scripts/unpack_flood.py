"""2차 폴더의 침수흔적도 zip을 data/raw/flood/<연도>/ 에 푼다 (zip 안 파일명이 cp949라 직접 디코딩)."""
import re, zipfile
from pathlib import Path

SRC = Path(__file__).resolve().parents[2]          # 2차/
OUT = Path(__file__).resolve().parents[1] / "data/raw/flood"

for z in sorted(SRC.glob("*침수흔적도*.zip")):
    year = re.match(r"(\d{4})", z.name).group(1)
    dst = OUT / year
    dst.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(z) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            raw = info.filename.encode("cp437") if not info.flag_bits & 0x800 else info.filename.encode()
            name = Path(raw.decode("cp949", errors="replace")).name
            (dst / name).write_bytes(zf.read(info))
    print(year, sorted(p.suffix for p in dst.iterdir()))
