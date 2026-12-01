"""250m 격자별 지표 계산 → data/work/grid.csv, data/work/trees2026.csv

지금 들어가는 지표: 가로수 개체수·수종 수(2026), 침수 연도 수(침수흔적도 2010~2025).
생활인구·더위·대기·바람은 데이터가 들어오면 같은 cell_id 로 붙인다.

격자: EPSG:5179 에서 250m 배수로 정렬 (국가지점번호·생활인구 250m 격자와 같은 기준이라고 가정).
shortcut: 생활인구 격자 파일을 받으면 cell_id 가 실제로 맞는지 확인할 것.
"""
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
TREE_XLSX = ROOT.parents[1] / "1차/2026 서울시 가로수 위치정보.xlsx"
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


def cell_of(x, y):
    return (x // CELL).astype(int).astype(str) + "_" + (y // CELL).astype(int).astype(str)


def main():
    t = load_trees()
    tg = gpd.GeoDataFrame(t, geometry=gpd.points_from_xy(t.lon, t.lat), crs=4326).to_crs(5179)
    tg["cell_id"] = cell_of(tg.geometry.x, tg.geometry.y)
    grid = tg.groupby("cell_id").agg(n_trees=("tree_id", "size"), n_species=("수종", "nunique")).reset_index()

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

    c = gpd.GeoSeries.from_xy(x0 + CELL / 2, y0 + CELL / 2, crs=5179).to_crs(4326)
    grid["lon"], grid["lat"] = c.x.round(6), c.y.round(6)
    grid.to_csv(WORK / "grid.csv", index=False, encoding="utf-8-sig")
    print(f"격자 {len(grid):,}개 → data/work/grid.csv")
    print(grid.describe().round(2).to_string())


if __name__ == "__main__":
    main()
