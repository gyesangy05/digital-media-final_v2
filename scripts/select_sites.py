"""격자 지표를 합쳐 후보지 7곳을 고르고 sites.csv / trees.csv 를 만든다 (HANDOFF §3~5).

입력: data/work/grid.csv, pop_cell.csv, flow_cell.csv, sdot_cell.csv, traffic_cell.csv, alltrees.csv(가로수 + 공원수목)
세 번째 지표: 차량 통행량 = 격자 안 하루 차량 주행거리(대·km, prep_traffic.py). 바람 정체 대신 (2026-12-04 결정)
종로구는 후보에서 뺌: 2012 가로수 자료에 종로구가 없어 나무 수치를 채울 수 없음 (2026-12-04 결정)
촘촘함 (2026-12-13 결정): 서울 가로수 주요 5종(은행·양버즘·느티·벚·이팝)만 놓고 봤을 때, 설치 지점 같은 노선 + 300m 안
  그루 수가 필터 통과 격자의 중앙값 이상 AND 최근접 간격 중앙값이 중앙값 이하인 격자만 (나무가 길에 일렬로 촘촘히 선 곳).
  S7 수종형은 제외. 주요 5종은 선정에만 쓰고 trees.csv에는 모든 수종을 그대로 넣음
인구 지표: 생활인구(OA-22784)와 유동인구(체류 30분 미만, OA-22892)의 서울 안 백분위 평균 = people (2026-12-01 결정)
대상지 종류: 격자 중심이 121장소 중 '공원' 영역 안이면 "공원·광장"(grid.park_area), 아니면 "가로"
  - 가로      : 설치 지점과 같은 노선 + 반경 300m 가로수
  - 공원·광장 : 반경 300m 가로수(노선 무관) + 반경 300m 공원수목
출력: out/sites.csv, out/trees.csv, out/indicator_choice.txt, data/work/density_cell.csv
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
MAJOR = {"은행나무", "양버즘나무", "느티나무", "벚나무류", "이팝나무"}   # 서울 가로수 상위 5종 (86%)

grid = pd.read_csv(WORK / "grid.csv")
pop = pd.read_csv(WORK / "pop_cell.csv")
flow = pd.read_csv(WORK / "flow_cell.csv")
sdot = pd.read_csv(WORK / "sdot_cell.csv")
traffic = pd.read_csv(WORK / "traffic_cell.csv")
trees = pd.read_csv(WORK / "alltrees.csv", low_memory=False)
tg = gpd.GeoDataFrame(trees, geometry=gpd.points_from_xy(trees.lon, trees.lat), crs=4326).to_crs(5179)
NO_SPECIES = {"기타", ""}

g = grid.merge(pop[["cell_id", "pop_mean"]], on="cell_id", how="left").merge(sdot, on="cell_id", how="left")
g = g.merge(flow, on="cell_id", how="left").merge(traffic, on="cell_id", how="left")
g["traffic"] = g.traffic.fillna(0)   # 격자 안에 차도가 없음
g[["pop_mean", "flow_mean"]] = g[["pop_mean", "flow_mean"]].fillna(0)   # 값 없는 격자 = 비식별(3명 미만)
g["people"] = (g.pop_mean.rank(pct=True) + g.flow_mean.rank(pct=True)) / 2
g["gu"] = tg.groupby("cell_id")["자치구"].agg(lambda s: s.mode().iat[0]).reindex(g.cell_id).values

# 수종 독특함: 칸 안 나무(수종 아는 것) 중 희귀 수종 비율 (가로수 + 공원수목, 정리된 수종명 기준)
known = tg[~tg["수종_정규"].fillna("").isin(NO_SPECIES)]
share = known["수종_정규"].value_counts(normalize=True)
rare = set(share[share < RARE].index)
g["rare_share"] = known.assign(rare=known["수종_정규"].isin(rare)).groupby("cell_id").rare.mean().reindex(g.cell_id).values

third, label = "traffic", "차량 통행량(하루 차량 주행거리)"


def site_trees(cid):
    """설치 지점(격자 안 반경 30m 이웃 나무가 가장 많은 나무)과 주변 나무, 집계 규칙"""
    r = g[g.cell_id == cid].iloc[0]
    inside = tg[tg.cell_id == cid]
    park = pd.notna(r.park_area)
    pool = inside if park else inside[inside.src == "가로수"]   # 가로 후보는 노선이 있는 가로수에서 설치 지점을 고름
    nb = pool.geometry.apply(lambda p: (pool.distance(p) <= POINT_R).sum())
    pt = pool.loc[nb.idxmax()]
    near = tg[tg.distance(pt.geometry) <= RADIUS]
    if park:
        return r, park, pt, near, f"반경 {RADIUS}m 가로수 + 공원수목"
    return r, park, pt, near[(near.src == "가로수") & (near["노선"] == pt["노선"])], f"같은 노선 + 반경 {RADIUS}m 가로수"


def density(cid):
    """주요 5종만: 그루 수, 최근접 간격 중앙값(m)"""
    m = site_trees(cid)[3]
    m = m[m["수종_정규"].isin(MAJOR)]
    if len(m) < 2:
        return len(m), np.inf
    xy = np.c_[m.geometry.x, m.geometry.y]
    d = np.hypot(*(xy[:, None] - xy[None]).transpose(2, 0, 1))
    np.fill_diagonal(d, np.inf)
    return len(m), float(np.median(d.min(1)))

# 공통 필터: 인구(생활+유동 백분위 평균) 상위 10% (서울 전체 격자 기준) AND 수종 3종 이상
p90 = g.people.quantile(0.9)
f = g[(g.people >= p90) & (g.n_species >= 3) & (g.gu != "종로구")].copy()
pct = lambda s: g[s.name].rank(pct=True).reindex(s.index)
for c in ["heat", "flood_years", third]:
    f[c + "_pct"] = g[c].rank(pct=True).loc[f.index]
f[["major_n", "major_gap"]] = [density(c) for c in f.cell_id]
dense = (f.major_n >= f.major_n.median()) & (f.major_gap <= f.major_gap.median())
f[["cell_id", "major_n", "major_gap"]].to_csv(WORK / "density_cell.csv", index=False)   # compare_alternates.py 가 같은 값을 씀

picked, rows = set(), []
def take(row, kind):
    picked.add(row.cell_id)
    rows.append((row.cell_id, kind))

# 기준형 3곳: 세 지표 모두 중간값 근처, 생활인구 순, 자치구 서로 다르게
third_ok = (f[third + "_pct"] - 0.5).abs().le(NEAR_MED)
base = f[dense & (f.heat_pct - 0.5).abs().le(NEAR_MED) & third_ok
         & (f.flood_years == g.flood_years.median())].sort_values("people", ascending=False)
# 2026-12-01 결정: 영등포 문래로26길은 길 위 유동인구(상권 길단위인구)가 하위 3%라 뺌
DROP = {"3787_7786"}
base = base[~base.cell_id.isin(DROP)]
gus = set()
for _, r in base.iterrows():
    if r.gu not in gus and len(gus) < 3:
        gus.add(r.gu); take(r, "기준")

# 특이형 4곳: 각 지표 1등 (동점이면 인구 지표 큰 곳)
for col, kind in [("heat", "더위"), ("flood_years", "침수"), (third, "차량"), ("rare_share", "수종")]:
    c = f[~f.cell_id.isin(picked) & f[col].notna() & (dense | (kind == "수종"))].sort_values([col, "people"], ascending=False)
    if len(c):
        take(c.iloc[0], kind)

# 설치 지점 + 주변 나무
site_rows, tree_rows = [], []
for i, (cid, kind) in enumerate(rows, 1):
    sid = f"S{i}"
    r, park, pt, near, rule = site_trees(cid)
    mn, mg = density(cid)
    lonlat = gpd.GeoSeries([pt.geometry], crs=5179).to_crs(4326).iloc[0]
    site_rows.append({
        "site_id": sid, "유형": kind, "대상지종류": "공원·광장" if park else "가로", "자치구": pt["자치구"],
        "노선": r.park_area if park else pt["노선"],
        "lon": round(lonlat.x, 6), "lat": round(lonlat.y, 6), "cell_id": cid,
        "생활인구_시간평균": round(r.pop_mean), "유동인구_시간평균": round(r.flow_mean, 1), "인구_백분위평균": round(r.people, 3), "더위_12-17시기온": round(r.heat, 2) if pd.notna(r.heat) else None,
        "침수연도수": int(r.flood_years), "차량주행거리_대km": r.traffic,
        "수종수_격자": int(r.n_species), "주요5종_그루": mn, "주요5종_간격_m": round(mg, 1), "희귀수종비율": round(r.rare_share, 3),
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
    f"세 번째 지표: {label} (바람 정체에서 교체, 2026-12-04). 종로구 제외\n"
    f"필터: 인구 백분위평균 ≥ {p90:.3f}(상위 10%) AND 수종 ≥ 3 → {len(f)}개 격자 통과\n"
    f"촘촘함(주요 5종 그루 ≥ {f.major_n.median():.0f}, 간격 중앙값 ≤ {f.major_gap.median():.1f}m, S7 수종형 제외) 통과: {int(dense.sum())}개 격자\n"
    f"기준형 후보(세 지표 중간값 근처 + 촘촘함): {len(base)}개 격자\n", encoding="utf-8")
print((OUT / "indicator_choice.txt").read_text(encoding="utf-8"))
print(pd.DataFrame(site_rows).drop(columns=["cell_id"]).to_string())
