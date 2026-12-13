"""나무 좌표를 TM(EPSG:5186, GRS80 중부원점 — 1:1000 수치지형도와 같은 좌표계)으로 넣고 간격을 다시 계산 (2026-12-13)

입력·출력: out/trees_2012매칭.csv, out/trees_차용값_목록.csv (덮어씀). match2012.py 끝에서 자동 실행, 따로 실행해도 됨 (scipy 필요 없음)
  x_tm, y_tm : TM 절대 좌표(m) — 토포코리아 등 수치지형도 모델과 그대로 겹침
  x_m,  y_m  : 설치 지점 TM 좌표를 뺀 값 (설치 지점 = 원점). 예전 위경도 근사식은 300m에서 최대 1.1m 틀려서 바꿈
  간격_m     : 판을 만드는 나무(판_구간수 있음)끼리 가장 가까운 다른 나무까지 거리 (12/12 결정 (a))
"""
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd

OUT = Path(__file__).resolve().parents[1] / "out"
TM = 5186

t = pd.read_csv(OUT / "trees_2012매칭.csv", encoding="utf-8-sig")
s = pd.read_csv(OUT / "sites.csv", encoding="utf-8-sig").set_index("site_id")
p = gpd.GeoSeries(gpd.points_from_xy(t.lon, t.lat), crs=4326).to_crs(TM)
o = gpd.GeoSeries(gpd.points_from_xy(s.lon, s.lat), crs=4326, index=s.index).to_crs(TM)
t["x_tm"], t["y_tm"] = p.x.round(2).values, p.y.round(2).values
t["x_m"] = (p.x.values - o.x.reindex(t.site_id).values).round(2)
t["y_m"] = (p.y.values - o.y.reindex(t.site_id).values).round(2)

t["간격_m"] = np.nan
for sid, g in t.groupby("site_id"):
    gv = g[g["판_구간수"].notna()]
    if len(gv) < 2:
        continue
    xy = gv[["x_m", "y_m"]].values
    d = np.hypot(*(xy[:, None] - xy[None]).transpose(2, 0, 1))
    np.fill_diagonal(d, np.inf)
    t.loc[gv.index, "간격_m"] = d.min(1).round(2)
assert t[["x_tm", "y_tm", "x_m", "y_m"]].notna().all().all()
assert (t.x_m.abs() < 400).all() and (t.y_m.abs() < 400).all()   # 후보지 반경 300m 안
t.to_csv(OUT / "trees_2012매칭.csv", index=False, encoding="utf-8-sig")

miss = pd.read_csv(OUT / "trees_차용값_목록.csv", encoding="utf-8-sig")
miss = miss.drop(columns=[c for c in ["x_m", "y_m", "x_tm", "y_tm"] if c in miss]).merge(t[["tree_id", "x_m", "y_m", "x_tm", "y_tm"]], on="tree_id", how="left")
miss.to_csv(OUT / "trees_차용값_목록.csv", index=False, encoding="utf-8-sig")
print("설치 지점 TM:", o.apply(lambda q: f"{q.x:.2f}, {q.y:.2f}").to_dict())
print(t.groupby("site_id").간격_m.median().round(1).to_dict())
