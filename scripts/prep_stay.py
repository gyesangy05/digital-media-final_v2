"""체류인구 250m(OA-22892, KT) 일 파일 → 격자별 시간당 '30분 미만 체류' 인구 = 유동인구 → data/work/flow_cell.csv

- 유동인구 = 체류 시간 코드 '000'(30분 미만으로 추정, 사이트에 코드 설명 없음) 인 사람 수 (2026-12-01 결정)
- 기간: data/raw/stay250 에 받은 일 파일 전부 (2026-11-13 ~ 11-26, 14일)
- '*'(3명 미만 비식별)는 0 으로 본다 (prep_pop.py 와 같음)
- 250m 격자 X·Y 좌표는 EPSG:5179 격자 중심 → x//250, y//250 이 build_grid.py 의 cell_id
"""
import sys, zipfile
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
ZIPS = sorted((ROOT / "data/raw/stay250").glob("SEOUL_STYTIME_04_250M_OPEN_NATIVE_*.zip"))
assert ZIPS, "data/raw/stay250 에 체류인구 파일이 없음"

sums = []
for z in ZIPS:
    with zipfile.ZipFile(z) as zf:
        df = pd.read_csv(zf.open(zf.namelist()[0]), encoding="cp949", usecols=[0, 3, 4, 5, 6, 7], dtype=str)
    df.columns = ["day", "x", "y", "hour", "stay", "total"]
    df = df[df.stay == "000"]
    df["total"] = pd.to_numeric(df.total, errors="coerce").fillna(0)
    df["cell_id"] = (df.x.astype(int) // 250).astype(str) + "_" + (df.y.astype(int) // 250).astype(str)
    sums.append(df.groupby(["day", "hour", "cell_id"], as_index=False).total.sum())   # 여러 행정동에 걸친 격자는 합침
    print(z.name, len(df), file=sys.stderr)
all_ = pd.concat(sums)
n_slots = all_[["day", "hour"]].drop_duplicates().shape[0]
cell = all_.groupby("cell_id").total.sum().div(n_slots).round(2).rename("flow_mean").reset_index()
out = ROOT / "data/work/flow_cell.csv"
cell.to_csv(out, index=False, encoding="utf-8-sig")
print(f"{len(ZIPS)}일, 시간대 {n_slots}개 → 격자 {len(cell):,}개 → {out.name}")
print(cell.flow_mean.describe())
