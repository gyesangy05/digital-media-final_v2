"""격자 지표를 합쳐 후보지 7곳을 고르고 sites.csv / trees.csv 를 만든다 (HANDOFF §3~5).

입력: data/work/grid.csv, pop_cell.csv, flow_cell.csv, sdot_cell.csv, alltrees.csv(가로수 + 공원수목)
인구 지표: 생활인구(OA-22784)와 유동인구(체류 30분 미만, OA-22892)의 서울 안 백분위 평균 = people (2026-12-01 결정)
대상지 종류: 격자 중심이 121장소 중 '공원' 영역 안이면 "공원·광장"(grid.park_area), 아니면 "가로"
  - 가로      : 설치 지점과 같은 노선 + 반경 300m 가로수
  - 공원·광장 : 반경 300m 가로수(노선 무관) + 반경 300m 공원수목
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
flow = pd.read_csv(WORK / "flow_cell.csv")
sdot = pd.read_csv(WORK / "sdot_cell.csv")
trees = pd.read_csv(WORK / "alltrees.csv", low_memory=False)
tg = gpd.GeoDataFrame(trees, geometry=gpd.points_from_xy(trees.lon, trees.lat), crs=4326).to_crs(5179)
NO_SPECIES = {"기타", ""}

g = grid.merge(pop[["cell_id", "pop_mean"]], on="cell_id", how="left").merge(sdot, on="cell_id", how="left")
g = g.merge(flow, on="cell_id", how="left")
g[["pop_mean", "flow_mean"]] = g[["pop_mean", "flow_mean"]].fillna(0)   # 값 없는 격자 = 비식별(3명 미만)
g["people"] = (g.pop_mean.rank(pct=True) + g.flow_mean.rank(pct=True)) / 2
g["gu"] = tg.groupby("cell_id")["자치구"].agg(lambda s: s.mode().iat[0]).reindex(g.cell_id).values

# 수종 독특함: 칸 안 나무(수종 아는 것) 중 희귀 수종 비율 (가로수 + 공원수목, 정리된 수종명 기준)
known = tg[~tg["수종_정규"].fillna("").isin(NO_SPECIES)]
share = known["수종_정규"].value_counts(normalize=True)
rare = set(share[share < RARE].index)
g["rare_share"] = known.assign(rare=known["수종_정규"].isin(rare)).groupby("cell_id").rare.mean().reindex(g.cell_id).values

# 세 번째 지표: 서울 안 편차 (상위 10% 값이 중간값보다 몇 % 높은가)
def spread(v):
    v = v.dropna()
    med = v.median()
    return np.inf if med == 0 else (v.quantile(0.9) - med) / med

dev = {"calm": spread(g.calm), "no2": spread(g.no2)}
third = max(dev, key=dev.get)
label = {"calm": "바람 정체(무풍 비율)", "no2": "대기질(NO2)"}[third]

# 공통 필터: 인구(생활+유동 백분위 평균) 상위 10% (서울 전체 격자 기준) AND 수종 3종 이상
p90 = g.people.quantile(0.9)
f = g[(g.people >= p90) & (g.n_species >= 3)].copy()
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
         & (f.flood_years == g.flood_years.median())].sort_values("people", ascending=False)
# 2026-12-01 결정: 영등포 문래로26길은 길 위 유동인구(상권 길단위인구)가 하위 3%라 빼고,
# 같은 규칙의 대안 중 종로(세 지표 모두 중간값 근처, 길 유동인구 상위권)를 먼저 넣음 (비교: out/alternates_S1_S4.csv)
DROP, FORCE = {"3787_7786"}, ["3818_7809"]
assert set(FORCE) <= set(base.cell_id), "FORCE 격자가 기준형 규칙을 벗어남"
base = base[~base.cell_id.isin(DROP)]
base = pd.concat([base[base.cell_id.isin(FORCE)], base[~base.cell_id.isin(FORCE)]])
gus = set()
for _, r in base.iterrows():
    if r.gu not in gus and len(gus) < 3:
        gus.add(r.gu); take(r, "기준")

# 특이형 4곳: 각 지표 1등 (동점이면 인구 지표 큰 곳)
for col, kind in [("heat", "더위"), ("flood_years", "침수"), (third, "대기·바람"), ("rare_share", "수종")]:
    c = f[~f.cell_id.isin(picked) & f[col].notna()].sort_values([col, "people"], ascending=False)
    if len(c):
        take(c.iloc[0], kind)

# 설치 지점 + 주변 나무
site_rows, tree_rows = [], []
for i, (cid, kind) in enumerate(rows, 1):
    sid = f"S{i}"
    r = g[g.cell_id == cid].iloc[0]
    inside = tg[tg.cell_id == cid]
    park = pd.notna(r.park_area)
    pool = inside if park else inside[inside.src == "가로수"]   # 가로 후보는 노선이 있는 가로수에서 설치 지점을 고름
    nb = pool.geometry.apply(lambda p: (pool.distance(p) <= POINT_R).sum())
    pt = pool.loc[nb.idxmax()]
    near = tg[tg.distance(pt.geometry) <= RADIUS]
    if park:
        rule = f"반경 {RADIUS}m 가로수 + 공원수목"
    else:
        near = near[(near.src == "가로수") & (near["노선"] == pt["노선"])]
        rule = f"같은 노선 + 반경 {RADIUS}m 가로수"
    lonlat = gpd.GeoSeries([pt.geometry], crs=5179).to_crs(4326).iloc[0]
    site_rows.append({
        "site_id": sid, "유형": kind, "대상지종류": "공원·광장" if park else "가로", "자치구": pt["자치구"],
        "노선": r.park_area if park else pt["노선"],
        "lon": round(lonlat.x, 6), "lat": round(lonlat.y, 6), "cell_id": cid,
        "생활인구_시간평균": round(r.pop_mean), "유동인구_시간평균": round(r.flow_mean, 1), "인구_백분위평균": round(r.people, 3), "더위_12-17시기온": round(r.heat, 2) if pd.notna(r.heat) else None,
        "침수연도수": int(r.flood_years), "무풍비율": r.calm, "NO2_ppm": r.no2,
        "수종수_격자": int(r.n_species), "희귀수종비율": round(r.rare_share, 3),
        "집계규칙": rule, "나무수": len(near), "공원수목수": int((near.src == "공원수목").sum()),
    })
    sp = near["수종"].value_counts()
    for _, t in near.iterrows():
        ll = gpd.GeoSeries([t.geometry], crs=5179).to_crs(4326).iloc[0]
        tree_rows.append({
            "site_id": sid, "tree_id": t.tree_id, "자료": t.src, "수종": t["수종"], "lon": round(ll.x, 7), "lat": round(ll.y, 7),
            "거리_m": round(t.geometry.distance(pt.geometry), 1),
            # 공원수목은 원자료에 치수가 있어 그대로 넣음. 가로수 치수(2012 매칭·항공 실측)는 민범 담당
            "수관너비_m": t.get("수관너비_m"), "수고_m": t.get("수고_m"), "흉고지름_cm": t.get("흉고지름_cm"),
            "값출처": "공원수목자료(OA-1324)" if t.src == "공원수목" else None,
            "수종개체수": int(sp[t["수종"]]), "수종비율": round(sp[t["수종"]] / len(near), 3),
        })

OUT.mkdir(exist_ok=True)
pd.DataFrame(site_rows).to_csv(OUT / "sites.csv", index=False, encoding="utf-8-sig")
pd.DataFrame(tree_rows).to_csv(OUT / "trees.csv", index=False, encoding="utf-8-sig")
(OUT / "indicator_choice.txt").write_text(
    f"편차(상위10%가 중간값보다 높은 비율): 무풍비율 {dev['calm']:.1%}, NO2 {dev['no2']:.1%}\n→ 세 번째 지표: {label}\n"
    f"필터: 인구 백분위평균 ≥ {p90:.3f}(상위 10%) AND 수종 ≥ 3 → {len(f)}개 격자 통과\n"
    f"기준형 후보(세 지표 중간값 근처): {len(base)}개 격자\n", encoding="utf-8")
print((OUT / "indicator_choice.txt").read_text(encoding="utf-8"))
print(pd.DataFrame(site_rows).drop(columns=["cell_id"]).to_string())
