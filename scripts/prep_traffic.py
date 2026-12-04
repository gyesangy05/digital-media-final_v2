"""차량 통행량 추정 (지점 실측 + 도로 위계) → data/work/traffic_cell.csv, traffic_check.csv

1) 교통량 지점 139곳(fetch_traffic.py)을 가장 가까운 OSM 도로(60m 안)에 붙여, 도로 등급별 '차로당 일 교통량' 중앙값을 구함
2) 모든 OSM 도로(roads_all)에 차로당 교통량 × 차로 수 = 추정 일 교통량.
   지점이 있는 도로(같은 도로명)는 그 지점들의 차로당 실측 평균, 없으면 등급별 중앙값
3) 250m 격자마다 Σ(추정 교통량 × 격자 안 도로 길이) = 하루 차량 주행거리(대·km) → 차가 많이 다니는 정도
   (자동차 배기가스·타이어 먼지 노출의 대리 지표, 2026-12-04 결정)
"""
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

ROOT = Path(__file__).resolve().parents[1]
WORK, OSM = ROOT / "data/work", ROOT / "data/raw/osm"
CELL = 250
SNAP = 60
# OSM에 차로 수가 없을 때 쓰는 기본값 (양방향 합)
LANES = {"motorway": 6, "trunk": 6, "primary": 6, "secondary": 4, "tertiary": 2, "unclassified": 2, "residential": 2, "living_street": 1}
# shortcut: 지점은 큰 도로에만 있어 tertiary 이하는 실측이 없음 → secondary 차로당 값에 이 비율을 곱함. 구간별 교통량 자료(KTDB 등)를 받으면 교체
BELOW = {"tertiary": 0.5, "unclassified": 0.25, "residential": 0.15, "living_street": 0.05}

r = gpd.read_file(OSM / "roads_all.gpkg").to_crs(5179)
r["cls"] = r.kind.str.replace("_link", "", regex=False)
r["lanes_n"] = pd.to_numeric(r.lanes.astype(str).str.extract(r"(\d+)")[0], errors="coerce")
r.loc[r.kind.str.endswith("_link") & r.lanes_n.isna(), "lanes_n"] = 1
r["lanes_n"] = r.lanes_n.fillna(r.cls.map(LANES)).clip(1, 12)
r.loc[r.oneway.isin(["yes", "-1"]) & r.lanes.isna(), "lanes_n"] = (r.lanes_n / 2).clip(lower=1)   # 일방통행인데 차로 정보 없으면 절반

# 1) 지점 → 도로 등급별 차로당 교통량
s = pd.read_csv(WORK / "traffic_spot.csv").query("vol_day > 0")   # 0 = 장비 고장으로 봄
sg = gpd.GeoDataFrame(s, geometry=gpd.points_from_xy(s.x, s.y), crs=5181).to_crs(5179)
# 지점은 간선도로에 있으므로, 60m 안 도로 중 등급이 가장 높은 도로(같으면 가까운 것)에 붙임
RANK = {c: i for i, c in enumerate(LANES)}
j = gpd.sjoin(sg.assign(geometry=sg.buffer(SNAP)), r[["cls", "lanes_n", "name", "geometry"]], predicate="intersects")
j["snap_m"] = [r.geometry[i].distance(p) for i, p in zip(j.index_right, sg.geometry.reindex(j.index))]
j = j.assign(rk=j.cls.map(RANK)).sort_values(["rk", "snap_m"]).loc[lambda d: ~d.index.duplicated()].sort_index()
j["per_lane"] = j.vol_day / j.lanes.where(j.lanes > 0, j.lanes_n)   # 측정 차로 수가 있으면 그걸로 나눔
per_lane = j.groupby("cls").per_lane.median()
print("도로 등급별 지점 수:", j.cls.value_counts().to_dict())
print("차로당 일 교통량 중앙값:", per_lane.round(0).to_dict())
for c in ["motorway", "trunk", "primary", "secondary"]:   # 지점이 없는 큰 도로 등급은 한 단계 아래/위 값으로
    if c not in per_lane:
        per_lane[c] = per_lane.get("primary", per_lane.median())
for c, k in BELOW.items():
    per_lane[c] = per_lane["secondary"] * k
by_name = j.dropna(subset=["name"]).groupby("name").per_lane.mean()   # 같은 이름 도로는 실측 평균을 이어서 씀
r["vol_est"] = r.name.map(by_name).fillna(r.cls.map(per_lane)) * r.lanes_n
assert r.vol_est.notna().all(), r[r.vol_est.isna()].cls.unique()
print(f"실측 도로명 {len(by_name)}개 → 도로 {r.name.isin(by_name.index).sum():,}개에 실측값 사용")

# 검증: 지점마다 자기 값을 빼고(같은 도로의 다른 지점만, 없으면 등급 중앙값) 추정해서 실측과 순위 비교
g = j.groupby("name").per_lane
loo = ((g.transform("sum") - j.per_lane) / (g.transform("count") - 1)).where(g.transform("count") > 1)
chk = j.assign(est_class=j.cls.map(per_lane) * j.lanes_n, est_loo=loo.fillna(j.cls.map(per_lane)) * j.lanes_n)
chk = chk[["spot_num", "spot_nm", "name", "cls", "lanes", "lanes_n", "snap_m", "vol_day", "est_class", "est_loo"]]
chk.round(0).to_csv(WORK / "traffic_check.csv", index=False, encoding="utf-8-sig")
rk = lambda c: chk.vol_day.rank().corr(chk[c].rank())
print(f"지점 {len(s)}곳 중 {SNAP}m 안 도로에 붙은 곳 {len(j)}곳. 실측-추정 순위상관: 등급만 {rk('est_class'):.2f}, 같은 도로명 다른 지점 {rk('est_loo'):.2f}")

# 3) 250m 격자별 차량 주행거리
x0, y0, x1, y1 = (np.array(r.total_bounds) // CELL * CELL).astype(int)
xs, ys = np.meshgrid(np.arange(x0, x1 + CELL, CELL), np.arange(y0, y1 + CELL, CELL))
cells = gpd.GeoDataFrame({"cell_id": [f"{x // CELL}_{y // CELL}" for x, y in zip(xs.ravel(), ys.ravel())]},
                         geometry=[box(x, y, x + CELL, y + CELL) for x, y in zip(xs.ravel(), ys.ravel())], crs=5179)
pieces = gpd.overlay(r[["vol_est", "geometry"]], cells, how="intersection", keep_geom_type=True)
pieces["vkt"] = pieces.vol_est * pieces.length / 1000
out = pieces.groupby("cell_id").vkt.sum().round(0).rename("traffic").reset_index()
out.to_csv(WORK / "traffic_cell.csv", index=False, encoding="utf-8-sig")
print(f"도로 {len(r):,}개 → 격자 {len(out):,}개", out.traffic.describe().round(0).to_dict())
