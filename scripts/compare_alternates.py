"""S1(기준)·S4(더위) 교체 후보 비교: 같은 선정 규칙의 다음 순위 격자 + 길단위인구 → out/alternates_S1_S4.csv

select_sites.py 와 같은 필터·규칙으로 후보를 다시 줄 세우고, 이미 뽑힌 7곳을 뺀 다음 순위를 보여준다.
길 위 유동인구는 crosscheck_flpop.py 와 같은 방식(500m 안 가장 가까운 상권, 최신 분기 백분위).
"""
import sys
from pathlib import Path
import geopandas as gpd
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
from fetch_seoul_api import fetch_all, key

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "data/work"
N = 5

grid = pd.read_csv(WORK / "grid.csv")
pop = pd.read_csv(WORK / "pop_cell.csv")
sdot = pd.read_csv(WORK / "sdot_cell.csv")
trees = pd.read_csv(WORK / "alltrees.csv", low_memory=False)
street = trees[trees.src == "가로수"]
sites = pd.read_csv(ROOT / "out/sites.csv")

g = grid.merge(pop[["cell_id", "pop_mean"]], on="cell_id", how="left").merge(sdot, on="cell_id", how="left")
g["pop_mean"] = g.pop_mean.fillna(0)
g["gu"] = trees.groupby("cell_id")["자치구"].agg(lambda s: s.mode().iat[0]).reindex(g.cell_id).values
g["노선"] = street.groupby("cell_id")["노선"].agg(lambda s: s.mode().iat[0] if len(s.dropna()) else None).reindex(g.cell_id).values

# select_sites.py 와 같은 규칙 (세 번째 지표 = calm, indicator_choice.txt)
f = g[(g.pop_mean >= pop.pop_mean.quantile(0.9)) & (g.n_species >= 3)].copy()
for c in ["heat", "flood_years", "calm"]:
    f[c + "_pct"] = g[c].rank(pct=True).loc[f.index]
f = f[~f.cell_id.isin(sites.cell_id) & f.park_area.isna()]   # 이미 뽑힌 곳, 공원 격자 제외

third_ok = f.calm.isna() | (f.calm_pct - 0.5).abs().le(0.2)
base = f[(f.heat_pct - 0.5).abs().le(0.2) & third_ok & (f.flood_years == g.flood_years.median())]
other_gu = set(sites[(sites["유형"] == "기준") & (sites.site_id != "S1")]["자치구"])   # 기준형은 자치구가 서로 달라야 함
alt1 = base[~base.gu.isin(other_gu)].sort_values("pop_mean", ascending=False).head(N).assign(교체대상="S1 기준")
alt4 = f[f.heat.notna()].sort_values(["heat", "pop_mean"], ascending=False).head(N).assign(교체대상="S4 더위")
# 현재 후보는 sites.csv 의 설치 지점·노선·자치구를 그대로 씀 (대안은 격자 중심 기준)
s = sites[sites.site_id.isin(["S1", "S4"])][["site_id", "cell_id", "lon", "lat", "노선", "자치구"]]
cur = g.drop(columns=["lon", "lat", "노선", "gu"]).merge(s.rename(columns={"자치구": "gu"}), on="cell_id")
cur["교체대상"] = cur.site_id.map({"S1": "S1 기준", "S4": "S4 더위"})
assert len(cur) == 2
c = pd.concat([cur.assign(구분="현재"), alt1.assign(구분="대안"), alt4.assign(구분="대안")])

# 길단위인구 (최신 분기)
cache = WORK / "flpop_relm.csv"
if not cache.exists():
    k = key()
    relm = pd.DataFrame(fetch_all(k, "TbgisTrdarRelm", []))
    flp = pd.DataFrame(fetch_all(k, "VwsmTrdarFlpopQq", []))
    flp = flp[flp.STDR_YYQU_CD == flp.STDR_YYQU_CD.max()][["TRDAR_CD", "STDR_YYQU_CD", "TOT_FLPOP_CO"]]
    relm.merge(flp, on="TRDAR_CD").to_csv(cache, index=False, encoding="utf-8-sig")
relm = pd.read_csv(cache)
relm["유동인구_백분위"] = relm.TOT_FLPOP_CO.rank(pct=True).round(3)
rg = gpd.GeoDataFrame(relm, geometry=gpd.points_from_xy(relm.XCNTS_VALUE, relm.YDNTS_VALUE), crs=5181).to_crs(5179)
cg = gpd.GeoDataFrame(c, geometry=gpd.points_from_xy(c.lon, c.lat), crs=4326).to_crs(5179)
j = gpd.sjoin_nearest(cg, rg[["TRDAR_CD_NM", "유동인구_백분위", "geometry"]], max_distance=500, distance_col="상권거리_m", how="left")
j = j[~j.index.duplicated()]

out = j.assign(생활인구_백분위=j.pop_mean.apply(lambda v: round((pop.pop_mean < v).mean(), 3)))[[
    "교체대상", "구분", "gu", "노선", "cell_id", "lon", "lat", "pop_mean", "생활인구_백분위", "heat", "flood_years", "calm",
    "n_species", "n_trees", "TRDAR_CD_NM", "상권거리_m", "유동인구_백분위"]].rename(columns={
    "gu": "자치구", "pop_mean": "생활인구", "heat": "더위_12-17시", "flood_years": "침수연도수", "calm": "무풍비율",
    "n_species": "수종수", "n_trees": "가로수수", "TRDAR_CD_NM": "가까운상권"})
out = out.round({"생활인구": 0, "더위_12-17시": 2, "무풍비율": 3, "상권거리_m": 0, "lon": 6, "lat": 6})
out.to_csv(ROOT / "out/alternates_S1_S4.csv", index=False, encoding="utf-8-sig")
print(f"기준형 후보 {len(base)}곳(이미 뽑힌 곳 제외)")
print(out.drop(columns=["cell_id", "lon", "lat"]).to_string())
