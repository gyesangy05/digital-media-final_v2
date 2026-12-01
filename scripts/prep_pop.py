"""생활인구 250m(OA-22784) 월 파일 → 격자별 시간당 평균 생활인구 → data/work/pop_cell.csv

- '*'(3명 이하 비식별)는 0 으로 본다
- 한 격자가 여러 행정동에 걸치면 같은 일자·시간끼리 먼저 더한다
- 격자코드 '다사53005450' = 국가지점번호: 문자 2개(100km 구역) + x 4자리 + y 4자리(10m 단위) → EPSG:5179 좌하단
"""
import sys, zipfile
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
ZIP = sorted((ROOT / "data/raw/pop").glob("250_LOCAL_RESD_??????.zip"))[-1]
XL, YL = "가나다라마바사아자차", "가나다라마바사아자차"


def code_to_cell(code):
    x = 700000 + XL.index(code[0]) * 100000 + int(code[2:6]) * 10
    y = 1300000 + YL.index(code[1]) * 100000 + int(code[6:10]) * 10
    return f"{x // 250}_{y // 250}"


assert code_to_cell("다사53005450") == f"{953000 // 250}_{1954500 // 250}"

sums = []
with zipfile.ZipFile(ZIP) as zf:
    for name in sorted(zf.namelist()):
        df = pd.read_csv(zf.open(name), encoding="cp949", usecols=[0, 1, 3, 4], dtype=str)
        df.columns = ["day", "hour", "code", "pop"]
        df["pop"] = pd.to_numeric(df["pop"], errors="coerce").fillna(0)
        df["day_h"] = df.hour.astype(int).between(7, 22)
        g = df.groupby(["day", "hour", "code", "day_h"], as_index=False)["pop"].sum()
        sums.append(g)
        print(name, len(g), file=sys.stderr)
all_ = pd.concat(sums)
n_slots = all_[["day", "hour"]].drop_duplicates().shape[0]
n_day = all_.loc[all_.day_h, ["day", "hour"]].drop_duplicates().shape[0]
cell = all_.groupby("code").pop.sum().div(n_slots).rename("pop_mean").to_frame()
cell["pop_daytime"] = all_[all_.day_h].groupby("code").pop.sum().div(n_day)
cell = cell.fillna(0).reset_index()
cell["cell_id"] = cell.code.map(code_to_cell)
out = ROOT / "data/work/pop_cell.csv"
cell.round(1).to_csv(out, index=False, encoding="utf-8-sig")
print(f"{ZIP.name}: 격자 {len(cell):,}개, 시간대 {n_slots} → {out.name}")
