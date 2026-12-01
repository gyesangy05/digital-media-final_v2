"""S-DoT 여름(7~8월) 주간 파일 → 센서별 지표 → 격자에 가장 가까운 센서 값 → data/work/sdot_cell.csv

센서 지표
- heat   : 12~17시 평균기온(℃), 10~45℃ 밖 값(-40 오류 코드 등) 제외  ※ 흑구온도는 센서 31대뿐이라 쓰지 않음
- calm   : 풍속 0.5m/s 미만인 시간의 비율 (바람 정체). 99% 이상인 센서(고장)와 공원·산 안 센서는 제외
- no2    : 이산화질소 시간평균의 중앙값(ppm), 2.0(측정 상한) 값 제외
격자에는 1km 안의 가장 가까운 센서 값을 붙인다 (없으면 빈칸).
"""
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RAW, WORK = ROOT / "data/raw/sdot", ROOT / "data/work"
COLS = {"시리얼": "serial", "측정시간": "t", "온도 평균(℃)": "temp", "풍속 평균(m/s)": "wind", "이산화질소 평균(ppm)": "no2"}
MAX_DIST = 1000

frames = []
for f in sorted(RAW.glob("S-DoT_NATURE_2026.0[6-8]*.csv")):
    d = pd.read_csv(f, encoding="cp949", index_col=False, usecols=list(COLS), dtype=str)
    frames.append(d.rename(columns=COLS))
d = pd.concat(frames)
d["t"] = pd.to_datetime(d.t, format="%Y-%m-%d_%H:%M:%S", errors="coerce")
d = d[d.t.dt.month.isin([7, 8])]
for c in ["temp", "wind", "no2"]:
    d[c] = pd.to_numeric(d[c], errors="coerce")
d.loc[d.no2 >= 2.0, "no2"] = np.nan
# 기온 -40℃는 센서 오류 코드(7~8월 20,776행). 여름에 나올 수 없는 값(10℃ 미만, 45℃ 초과)은 버림
d.loc[~d.temp.between(10, 45), "temp"] = np.nan
print(f"7~8월 {len(d):,}행, 기간 {d.t.min()} ~ {d.t.max()}")

g = d.groupby("serial")
s = pd.DataFrame({
    "heat": d[d.t.dt.hour.between(12, 17)].groupby("serial").temp.mean(),
    "n_temp": g.temp.count(),
    "calm": d.dropna(subset=["wind"]).assign(c=lambda x: x.wind < 0.5).groupby("serial").c.mean(),
    "n_wind": g.wind.count(),
    "no2": g.no2.median(),
    "n_no2": g.no2.count(),
})
# 관측이 너무 적은 센서는 버림 (2주 미만)
for v, n in [("heat", "n_temp"), ("calm", "n_wind"), ("no2", "n_no2")]:
    s.loc[s[n] < 24 * 14, v] = np.nan
# 두 달 내내 무풍(99% 이상)인 센서는 풍속계 고장으로 보고 제외 (2026-12-01 결정, 7대)
broken = s.calm >= 0.99
print("고장 의심 풍속 센서 제외:", int(broken.sum()))
s.loc[broken, "calm"] = np.nan
loc = pd.read_excel(RAW / "locations.xlsx", header=0).iloc[:, [1, 2, 4, 5]]
loc.columns = ["serial", "addr", "lat", "lon"]
s = s.join(loc.set_index("serial"), how="inner")
# 공원·산 안 풍속 센서는 숲에 바람이 막혀 길 상태를 대표하지 못함 → 제외 (2026-12-01 결정, S6 성산근린공원 센서)
in_park = s.addr.fillna("").str.contains(r"공원|산 ?\d|문화비축기지") & s.calm.notna()
print("공원·산 풍속 센서 제외:", int(in_park.sum()))
s.loc[in_park, "calm"] = np.nan
s = s.drop(columns="addr")
s.round(4).to_csv(WORK / "sdot_sensor.csv", encoding="utf-8-sig")
print("센서 수:", {v: int(s[v].notna().sum()) for v in ["heat", "calm", "no2"]})

grid = pd.read_csv(WORK / "grid.csv")
cells = gpd.GeoDataFrame(grid[["cell_id"]], geometry=gpd.points_from_xy(grid.lon, grid.lat), crs=4326).to_crs(5179)
out = grid[["cell_id"]].copy()
for v in ["heat", "calm", "no2"]:
    sv = s[s[v].notna()]
    sg = gpd.GeoDataFrame(sv[[v]], geometry=gpd.points_from_xy(sv.lon, sv.lat), crs=4326).to_crs(5179)
    j = gpd.sjoin_nearest(cells, sg, max_distance=MAX_DIST, distance_col="dist")
    j = j[~j.index.duplicated()]
    out[v] = j[v].reindex(out.index)
    out[v + "_dist"] = j["dist"].round(0).reindex(out.index)
out.to_csv(WORK / "sdot_cell.csv", index=False, encoding="utf-8-sig")
print(out.notna().mean().round(3).to_string())
