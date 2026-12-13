"""후보지 7곳의 교체 후보 비교: 같은 선정 규칙의 다음 순위 격자 + 길단위인구 → out/alternates.csv

select_sites.py 와 같은 지표·필터(인구 백분위평균 상위 10%, 수종 3종 이상, 종로구 제외, 주요 5종 촘촘함 — S7 수종형 제외)로 유형마다 다시 줄 세우고,
이미 뽑힌 7곳을 뺀 다음 순위 N곳을 보여준다. 기준형은 S1~S3 공통 후보 하나로 묶음 (자치구가 겹치면 바로 쓸 수 없음).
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
RARE = 0.01

grid = pd.read_csv(WORK / "grid.csv")
pop = pd.read_csv(WORK / "pop_cell.csv")
trees = pd.read_csv(WORK / "alltrees.csv", low_memory=False)
street = trees[trees.src == "가로수"]
sites = pd.read_csv(ROOT / "out/sites.csv")

# select_sites.py 와 같은 지표
g = grid.merge(pop[["cell_id", "pop_mean"]], on="cell_id", how="left")
for name in ["sdot_cell", "flow_cell", "traffic_cell"]:
    g = g.merge(pd.read_csv(WORK / f"{name}.csv"), on="cell_id", how="left")
g["traffic"] = g.traffic.fillna(0)
g[["pop_mean", "flow_mean"]] = g[["pop_mean", "flow_mean"]].fillna(0)
g["people"] = (g.pop_mean.rank(pct=True) + g.flow_mean.rank(pct=True)) / 2
g["gu"] = trees.groupby("cell_id")["자치구"].agg(lambda s: s.mode().iat[0]).reindex(g.cell_id).values
g["노선"] = street.groupby("cell_id")["노선"].agg(lambda s: s.mode().iat[0] if len(s.dropna()) else None).reindex(g.cell_id).values
known = trees[~trees["수종_정규"].fillna("").isin({"기타", ""})]
share = known["수종_정규"].value_counts(normalize=True)
g["rare_share"] = known.assign(rare=known["수종_정규"].isin(set(share[share < RARE].index))).groupby("cell_id").rare.mean().reindex(g.cell_id).values

f = g[(g.people >= g.people.quantile(0.9)) & (g.n_species >= 3) & (g.gu != "종로구")].copy()
for c in ["heat", "traffic"]:
    f[c + "_pct"] = g[c].rank(pct=True).loc[f.index]
dc = pd.read_csv(WORK / "density_cell.csv")   # select_sites.py 가 필터 통과 격자 전체로 만든 값 → 기준선도 전체 중앙값
f = f.merge(dc, on="cell_id", how="left").set_index(f.index)
f["dense"] = (f.major_n >= dc.major_n.median()) & (f.major_gap <= dc.major_gap.median())
f = f[~f.cell_id.isin(sites.cell_id) & ~f.cell_id.isin({"3787_7786"})]   # 이미 뽑힌 곳, select_sites.py 의 DROP

base = f[f.dense & (f.heat_pct - 0.5).abs().le(0.2) & (f.traffic_pct - 0.5).abs().le(0.2) & (f.flood_years == g.flood_years.median())]
alts = [base.sort_values("people", ascending=False).head(N).assign(교체대상="기준(S1~S3)")]
for sid, col in [("S4", "heat"), ("S5", "flood_years"), ("S6", "traffic"), ("S7", "rare_share")]:
    kind = sites.set_index("site_id").at[sid, "유형"]
    alts.append(f[f[col].notna() & (f.dense | (col == "rare_share"))].sort_values([col, "people"], ascending=False).head(N).assign(교체대상=f"{sid} {kind}"))

# 현재 후보는 sites.csv 의 설치 지점·노선·자치구를 그대로 씀 (대안은 격자 중심 기준)
s = sites[["site_id", "유형", "cell_id", "lon", "lat", "노선", "자치구"]]
cur = g.drop(columns=["lon", "lat", "노선", "gu"]).merge(pd.read_csv(WORK / "density_cell.csv"), on="cell_id", how="left").merge(s.rename(columns={"자치구": "gu"}), on="cell_id")
cur["교체대상"] = [f"{i} {k}" if k != "기준" else "기준(S1~S3)" for i, k in zip(cur.site_id, cur["유형"])]
assert len(cur) == len(sites) == 7
c = pd.concat([cur.assign(구분="현재 " + cur.site_id)] + [a.assign(구분="대안") for a in alts], ignore_index=True)
order = {k: i for i, k in enumerate(["기준(S1~S3)", "S4 더위", "S5 침수", "S6 차량", "S7 수종"])}
c = c.assign(_o=c.교체대상.map(order), _alt=c.구분.eq("대안")).sort_values(["_o", "_alt", "구분"], kind="stable").drop(columns=["_o", "_alt"])

# 길단위인구 (최신 분기)
cache = WORK / "flpop_relm.csv"
if not cache.exists():
    k = key()
    relm = pd.DataFrame(fetch_all(k, "TbgisTrdarRelm", []))
    flp = pd.DataFrame(fetch_all(k, "VwsmTrdarFlpopQq", []))
    flp = flp[flp.STDR_YYQU_CD == flp.STDR_YYQU_CD.max()][["TRDAR_CD", "STDR_YYQU_CD", "TOT_FLPOP_CO"]]
    relm.merge(flp, on="TRDAR_CD").to_csv(cache, index=False, encoding="utf-8-sig")
relm = pd.read_csv(cache)
relm["길단위인구_백분위"] = relm.TOT_FLPOP_CO.rank(pct=True).round(3)
rg = gpd.GeoDataFrame(relm, geometry=gpd.points_from_xy(relm.XCNTS_VALUE, relm.YDNTS_VALUE), crs=5181).to_crs(5179)
cg = gpd.GeoDataFrame(c, geometry=gpd.points_from_xy(c.lon, c.lat), crs=4326).to_crs(5179)
j = gpd.sjoin_nearest(cg, rg[["TRDAR_CD_NM", "길단위인구_백분위", "geometry"]], max_distance=500, distance_col="상권거리_m", how="left")
j = j[~j.index.duplicated()]

out = j[["교체대상", "구분", "gu", "노선", "cell_id", "lon", "lat", "pop_mean", "flow_mean", "people", "heat", "flood_years", "traffic",
         "rare_share", "major_n", "major_gap", "n_species", "n_trees", "TRDAR_CD_NM", "상권거리_m", "길단위인구_백분위"]].rename(columns={
    "gu": "자치구", "pop_mean": "생활인구", "flow_mean": "유동인구", "people": "인구_백분위평균", "heat": "더위_12-17시",
    "flood_years": "침수연도수", "traffic": "차량주행거리_대km", "rare_share": "희귀수종비율", "major_n": "주요5종_그루", "major_gap": "주요5종_간격_m",
    "n_species": "수종수", "n_trees": "가로수수", "TRDAR_CD_NM": "가까운상권"})
out = out.round({"생활인구": 0, "유동인구": 1, "인구_백분위평균": 3, "더위_12-17시": 2, "희귀수종비율": 3, "주요5종_간격_m": 1, "상권거리_m": 0, "lon": 6, "lat": 6})
out.to_csv(ROOT / "out/alternates.csv", index=False, encoding="utf-8-sig")
print(f"필터 통과 {len(f)}곳, 기준형 후보 {len(base)}곳 (이미 뽑힌 곳 제외)")
print(out.drop(columns=["cell_id", "lon", "lat"]).to_string())
