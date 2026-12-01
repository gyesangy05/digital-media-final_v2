"""격자 지표를 합쳐 후보지 7곳을 고르고 sites.csv / trees.csv 를 만든다 (HANDOFF §3~5).

입력: data/work/grid.csv, pop_cell.csv, sdot_cell.csv, trees2026.csv
출력: out/sites.csv, out/trees.csv, out/indicator_choice.txt
"""
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
WORK, OUT = ROOT / "data/work", ROOT / "out"
RADIUS = 300            # 나무 집계 반경(m)
POINT_R = 30            # 설치 지점: 이 반경 안 이웃 나무가 가장 많은 나무
NEAR_MED = 0.2          # 기준형: 백분위 0.5 ± 0.2
RARE = 0.01             # 서울 전체 1% 미만인 수종 = 희귀 수종

grid = pd.read_csv(WORK / "grid.csv")
pop = pd.read_csv(WORK / "pop_cell.csv")
sdot = pd.read_csv(WORK / "sdot_cell.csv")
trees = pd.read_csv(WORK / "trees2026.csv")
tg = gpd.GeoDataFrame(trees, geometry=gpd.points_from_xy(trees.lon, trees.lat), crs=4326).to_crs(5179)
tg["cell_id"] = (tg.geometry.x // 250).astype(int).astype(str) + "_" + (tg.geometry.y // 250).astype(int).astype(str)

g = grid.merge(pop[["cell_id", "pop_mean"]], on="cell_id", how="left").merge(sdot, on="cell_id", how="left")
g["pop_mean"] = g.pop_mean.fillna(0)
g["gu"] = tg.groupby("cell_id")["자치구"].agg(lambda s: s.mode().iat[0]).reindex(g.cell_id).values

# 수종 독특함: 칸 안 나무 중 희귀 수종 비율, 최다 수종 비율
share = trees["수종"].value_counts(normalize=True)
rare = set(share[share < RARE].index)
tg["rare"] = tg["수종"].isin(rare)
g["rare_share"] = tg.groupby("cell_id").rare.mean().reindex(g.cell_id).values
g["top_share"] = tg.groupby("cell_id")["수종"].agg(lambda s: s.value_counts(normalize=True).iat[0]).reindex(g.cell_id).values

# 세 번째 지표: 서울 안 편차 (상위 10% 값이 중간값보다 몇 % 높은가)
def spread(v):
    v = v.dropna()
    med = v.median()
    return np.inf if med == 0 else (v.quantile(0.9) - med) / med

dev = {"calm": spread(g.calm), "no2": spread(g.no2)}
third = max(dev, key=dev.get)
label = {"calm": "바람 정체(무풍 비율)", "no2": "대기질(NO2)"}[third]

# 공통 필터: 생활인구 상위 10% (서울 전체 격자 기준) AND 수종 3종 이상
p90 = pop.pop_mean.quantile(0.9)
f = g[(g.pop_mean >= p90) & (g.n_species >= 3)].copy()
pct = lambda s: g[s.name].rank(pct=True).reindex(s.index)
for c in ["heat", "flood_years", third]:
    f[c + "_pct"] = g[c].rank(pct=True).loc[f.index]

picked, rows = set(), []
def take(row, kind):
    picked.add(row.cell_id)
    rows.append((row.cell_id, kind))

# 기준형 3곳: 세 지표 모두 중간값 근처, 생활인구 순, 자치구 서로 다르게
# 세 번째 지표는 센서가 적어 빈 격자가 많음 → 값이 없으면 더위·침수만 보고 판단 (2026-12-01 결정)
third_ok = f[third].isna() | (f[third + "_pct"] - 0.5).abs().le(NEAR_MED)
base = f[(f.heat_pct - 0.5).abs().le(NEAR_MED) & third_ok
         & (f.flood_years == g.flood_years.median())].sort_values("pop_mean", ascending=False)
gus = set()
for _, r in base.iterrows():
    if r.gu not in gus and len(gus) < 3:
        gus.add(r.gu); take(r, "기준")

# 특이형 4곳: 각 지표 1등 (동점이면 생활인구 큰 곳)
for col, kind in [("heat", "더위"), ("flood_years", "침수"), (third, "대기·바람"), ("rare_share", "수종")]:
    c = f[~f.cell_id.isin(picked) & f[col].notna()].sort_values([col, "pop_mean"], ascending=False)
    if len(c):
        take(c.iloc[0], kind)

# 설치 지점 + 주변 나무
site_rows, tree_rows = [], []
for i, (cid, kind) in enumerate(rows, 1):
    sid = f"S{i}"
    r = g[g.cell_id == cid].iloc[0]
    inside = tg[tg.cell_id == cid]
    nb = inside.geometry.apply(lambda p: (inside.distance(p) <= POINT_R).sum())
    pt = inside.loc[nb.idxmax()]
    near = tg[tg.distance(pt.geometry) <= RADIUS]
    near = near[near["노선"] == pt["노선"]]   # 가로 후보: 같은 노선만
    lonlat = gpd.GeoSeries([pt.geometry], crs=5179).to_crs(4326).iloc[0]
    site_rows.append({
        "site_id": sid, "유형": kind, "대상지종류": "가로", "자치구": pt["자치구"], "노선": pt["노선"],
        "lon": round(lonlat.x, 6), "lat": round(lonlat.y, 6), "cell_id": cid,
        "생활인구_시간평균": round(r.pop_mean), "더위_12-17시기온": round(r.heat, 2) if pd.notna(r.heat) else None,
        "침수연도수": int(r.flood_years), "무풍비율": r.calm, "NO2_ppm": r.no2,
        "수종수_격자": int(r.n_species), "희귀수종비율": round(r.rare_share, 3),
        "집계규칙": f"같은 노선 + 반경 {RADIUS}m 가로수", "나무수": len(near),
    })
    sp = near["수종"].value_counts()
    for _, t in near.iterrows():
        ll = gpd.GeoSeries([t.geometry], crs=5179).to_crs(4326).iloc[0]
        tree_rows.append({
            "site_id": sid, "tree_id": t.tree_id, "수종": t["수종"], "lon": round(ll.x, 7), "lat": round(ll.y, 7),
            "거리_m": round(t.geometry.distance(pt.geometry), 1),
            "수관너비_m": None, "수고_m": None, "흉고지름_cm": None, "값출처": None,
            "수종개체수": int(sp[t["수종"]]), "수종비율": round(sp[t["수종"]] / len(near), 3),
        })

OUT.mkdir(exist_ok=True)
pd.DataFrame(site_rows).to_csv(OUT / "sites.csv", index=False, encoding="utf-8-sig")
pd.DataFrame(tree_rows).to_csv(OUT / "trees.csv", index=False, encoding="utf-8-sig")
(OUT / "indicator_choice.txt").write_text(
    f"편차(상위10%가 중간값보다 높은 비율): 무풍비율 {dev['calm']:.1%}, NO2 {dev['no2']:.1%}\n→ 세 번째 지표: {label}\n"
    f"필터: 생활인구 ≥ {p90:.0f}명(상위 10%) AND 수종 ≥ 3 → {len(f)}개 격자 통과\n"
    f"기준형 후보(세 지표 중간값 근처): {len(base)}개 격자\n", encoding="utf-8")
print((OUT / "indicator_choice.txt").read_text(encoding="utf-8"))
print(pd.DataFrame(site_rows).drop(columns=["cell_id"]).to_string())
