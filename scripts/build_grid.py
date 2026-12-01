"""250m 격자별 지표 계산 → data/work/grid.csv, trees2026.csv, alltrees.csv

지금 들어가는 지표: 가로수·공원수목 개체수, 수종 수, 침수 연도 수(침수흔적도 2010~2025), 공원·광장 여부.
공원·광장 = 실시간 도시데이터 121장소 영역 중 CATEGORY '공원' 33곳. 격자 중심이 그 안이면 park_area 에 장소명.
공원수목(OA-1324)은 사유지 나무가 섞여 있어 이 33곳 영역 안의 나무만 쓴다.
수종 정리: '공분'(빈 식재 구덩이로 판단)·'(수동)폭염그늘막'은 나무가 아니므로 제외,
'은행나무 암나무'→'은행나무', '왕벚나무'·'벚나무'→'벚나무류', '기타'·빈칸은 수종 수에 안 셈.
생활인구·더위·대기·바람은 데이터가 들어오면 같은 cell_id 로 붙인다.

격자: EPSG:5179 에서 250m 배수로 정렬 = 생활인구 250m 격자(국가지점번호)와 같음.
(2026-10 생활인구와 대조: 나무 있는 격자의 99.4% 가 생활인구 격자에 있음)
"""
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
TREE_XLSX = ROOT.parents[1] / "1차/2026 서울시 가로수 위치정보.xlsx"
PARK_CSV = ROOT / "data/raw/parktrees/parktrees_wgs.csv"   # OA-1324 (fetch_seoul_api.py 로 받음)
PLACES = ROOT / "data/raw/places/areas.shp"            # OA-21285 '서울시 주요 121장소 영역'
NON_TREE = {"공분", "(수동)폭염그늘막"}
NO_SPECIES = {"기타", ""}
FLOOD = ROOT / "data/raw/flood"
WORK = ROOT / "data/work"
CELL = 250


def load_trees():
    cache = WORK / "trees2026.csv"
    if cache.exists():
        return pd.read_csv(cache)
    sheets = pd.read_excel(TREE_XLSX, sheet_name=None, header=2)
    df = pd.concat([s.assign(관리청=k) for k, s in sheets.items()], ignore_index=True)
    df = df.rename(columns={"좌표(경도)": "lon", "좌표(위도)": "lat", "도로명 주소": "도로명주소", "지번 주소": "지번주소"})
    df["lon"] = pd.to_numeric(df["lon"], errors="coerce")
    df["lat"] = pd.to_numeric(df["lat"], errors="coerce")
    bad = ~df["lon"].between(126.7, 127.3) | ~df["lat"].between(37.4, 37.75)
    print(f"가로수 {len(df):,}건, 좌표 이상 {bad.sum():,}건 제외")
    df = df[~bad].reset_index(drop=True)
    df.insert(0, "tree_id", "T26_" + df.index.astype(str))
    WORK.mkdir(parents=True, exist_ok=True)
    df.to_csv(cache, index=False, encoding="utf-8-sig")
    return df


def species_key(name):
    s = str(name).strip().replace(" 암나무", "").replace(" 수나무", "")
    return "벚나무류" if "벚나무" in s else s


def load_park():
    p = pd.read_csv(PARK_CSV, low_memory=False)
    return pd.DataFrame({
        "tree_id": "P_" + p.UNQ_NO.astype(int).astype(str), "src": "공원수목", "수종": p.TREE_NM.astype(str).str.strip(),
        "lon": pd.to_numeric(p.LOT), "lat": pd.to_numeric(p.LAT), "자치구": p.GU_NM, "노선": None, "장소": p.PSTN,
        "수관너비_m": p.ASCTL_BRETH, "수고_m": p.THT_HGT, "흉고지름_cm": p.BHT_DMM,
    })


def cell_of(x, y):
    return (x // CELL).astype(int).astype(str) + "_" + (y // CELL).astype(int).astype(str)


def main():
    t = load_trees()
    t = t[~t["수종"].isin(NON_TREE)].assign(src="가로수")
    parks = gpd.read_file(PLACES).query("CATEGORY == '공원'")[["AREA_NM", "geometry"]].to_crs(5179)
    pk = load_park()
    pk = gpd.GeoDataFrame(pk, geometry=gpd.points_from_xy(pk.lon, pk.lat), crs=4326).to_crs(5179)
    pk = gpd.sjoin(pk, parks, predicate="within").drop(columns="index_right")
    pk = pk[~pk.index.duplicated()].assign(장소=lambda d: d.AREA_NM).drop(columns=["AREA_NM", "geometry"])
    a = pd.concat([t[["tree_id", "src", "수종", "lon", "lat", "자치구", "노선"]], pk], ignore_index=True)
    a["수종_정규"] = a["수종"].map(species_key)
    tg = gpd.GeoDataFrame(a, geometry=gpd.points_from_xy(a.lon, a.lat), crs=4326).to_crs(5179)
    tg["cell_id"] = cell_of(tg.geometry.x, tg.geometry.y)
    tg.drop(columns="geometry").to_csv(WORK / "alltrees.csv", index=False, encoding="utf-8-sig")
    sp = tg[~tg["수종_정규"].isin(NO_SPECIES)]
    grid = pd.DataFrame({
        "n_trees": tg[tg.src == "가로수"].groupby("cell_id").size(),
        "n_park": tg[tg.src == "공원수목"].groupby("cell_id").size(),
        "n_species": sp.groupby("cell_id")["수종_정규"].nunique(),
    }).fillna(0).astype(int).rename_axis("cell_id").reset_index()
    print(f"가로수 {len(t):,}건(나무 아닌 항목 제외), 공원·광장 33곳 안 공원수목 {len(pk):,}건")

    # 침수: 격자마다 침수 폴리곤이 걸친 연도 수
    ij = grid.cell_id.str.split("_", expand=True).astype(int)
    x0, y0 = ij[0] * CELL, ij[1] * CELL
    cells = gpd.GeoDataFrame(grid[["cell_id"]], geometry=gpd.GeoSeries.from_xy(x0 + CELL / 2, y0 + CELL / 2).buffer(CELL / 2, cap_style="square"), crs=5179)
    hits = []
    for d in sorted(FLOOD.iterdir()):
        f = gpd.read_file(next(d.glob("*.shp")), columns=[]).to_crs(5179)
        f = f[f.geometry.notna()]
        f["geometry"] = f.geometry.make_valid()
        j = gpd.sjoin(cells, f, predicate="intersects")[["cell_id"]].drop_duplicates()
        hits.append(j.assign(year=d.name))
        print(d.name, "침수 격자", len(j))
    fy = pd.concat(hits).groupby("cell_id").year.nunique().rename("flood_years")
    grid = grid.merge(fy, on="cell_id", how="left").fillna({"flood_years": 0})
    grid["flood_years"] = grid.flood_years.astype(int)

    ctr = gpd.GeoDataFrame(grid[["cell_id"]], geometry=gpd.GeoSeries.from_xy(x0 + CELL / 2, y0 + CELL / 2), crs=5179)
    pa = gpd.sjoin(ctr, parks, predicate="within")
    grid["park_area"] = pa[~pa.index.duplicated()].AREA_NM.reindex(grid.index)
    print("공원·광장 격자", grid.park_area.notna().sum())
    c = gpd.GeoSeries.from_xy(x0 + CELL / 2, y0 + CELL / 2, crs=5179).to_crs(4326)
    grid["lon"], grid["lat"] = c.x.round(6), c.y.round(6)
    grid.to_csv(WORK / "grid.csv", index=False, encoding="utf-8-sig")
    print(f"격자 {len(grid):,}개 → data/work/grid.csv")
    print(grid.describe().round(2).to_string())


if __name__ == "__main__":
    main()
