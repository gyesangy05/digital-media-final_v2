"""후보지 유동인구 교차 확인: 상권분석서비스 길단위인구(분기) → out/crosscheck_flpop.csv

후보지마다 중심점이 500m 안에서 가장 가까운 상권을 찾아, 최신 분기 길단위인구와
서울 전체 상권 중 백분위를 붙인다. 생활인구(실내 포함)와 길 위 유동인구가 같은 방향인지 보는 용도.
"""
import sys
from pathlib import Path
import geopandas as gpd
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
from fetch_seoul_api import fetch_all, key

ROOT = Path(__file__).resolve().parents[1]
MAX_DIST = 500

# 받은 상권·길단위인구는 data/work 에 저장해 재사용 (compare_alternates.py 와 공유, 새 분기를 받으려면 지울 것)
cache = ROOT / "data/work/flpop_relm.csv"
if not cache.exists():
    k = key()
    relm = pd.DataFrame(fetch_all(k, "TbgisTrdarRelm", []))
    flp = pd.DataFrame(fetch_all(k, "VwsmTrdarFlpopQq", []))
    flp = flp[flp.STDR_YYQU_CD == flp.STDR_YYQU_CD.max()][["TRDAR_CD", "STDR_YYQU_CD", "TOT_FLPOP_CO"]]
    relm.merge(flp, on="TRDAR_CD", how="inner").to_csv(cache, index=False, encoding="utf-8-sig")
relm = pd.read_csv(cache)
q = relm.STDR_YYQU_CD.iat[0]
relm["TOT_FLPOP_CO"] = relm.TOT_FLPOP_CO.astype(float)
relm["RELM_AR"] = relm.RELM_AR.astype(float)
relm["유동인구_백분위"] = relm.TOT_FLPOP_CO.rank(pct=True).round(3)
relm["면적당_백분위"] = (relm.TOT_FLPOP_CO / relm.RELM_AR).rank(pct=True).round(3)
rg = gpd.GeoDataFrame(relm, geometry=gpd.points_from_xy(relm.XCNTS_VALUE.astype(float), relm.YDNTS_VALUE.astype(float)), crs=5181).to_crs(5179)

sites = pd.read_csv(ROOT / "out/sites.csv")
pop = pd.read_csv(ROOT / "data/work/pop_cell.csv")
sites["생활인구_백분위"] = sites["생활인구_시간평균"].apply(lambda v: round((pop.pop_mean < v).mean(), 3))
sg = gpd.GeoDataFrame(sites, geometry=gpd.points_from_xy(sites.lon, sites.lat), crs=4326).to_crs(5179)
j = gpd.sjoin_nearest(sg, rg[["TRDAR_CD_NM", "TRDAR_SE_CD_NM", "TOT_FLPOP_CO", "유동인구_백분위", "면적당_백분위", "geometry"]],
                      max_distance=MAX_DIST, distance_col="상권거리_m", how="left")
j = j[~j.index.duplicated()]
out = j[["site_id", "유형", "자치구", "노선", "생활인구_시간평균", "생활인구_백분위", "TRDAR_CD_NM", "TRDAR_SE_CD_NM",
         "상권거리_m", "TOT_FLPOP_CO", "유동인구_백분위", "면적당_백분위"]].rename(columns={
    "TRDAR_CD_NM": "가까운상권", "TRDAR_SE_CD_NM": "상권구분", "TOT_FLPOP_CO": f"길단위인구_{q}"})
out["상권거리_m"] = out["상권거리_m"].round(0)
out.to_csv(ROOT / "out/crosscheck_flpop.csv", index=False, encoding="utf-8-sig")
print(f"상권 {len(relm):,}곳, 분기 {q}")
print(out.to_string())
