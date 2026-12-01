"""작업용 인터랙티브 지도 → out/map.html (레이어 켜고 끄기)

레이어: 생활인구 상위 10% 격자, 더위, 침수 연도 수, 세 번째 지표, 후보지 7곳, 후보지 주변 나무
주의: 2026 가로수 가공 결과가 들어가므로 공개 배포하지 않는다 (공공누리 4유형).
"""
from pathlib import Path
import folium
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
WORK, OUT = ROOT / "data/work", ROOT / "out"
H = 0.00113, 0.00141   # 250m 격자의 대략 위도·경도 반폭 (서울 위도 기준)

g = pd.read_csv(WORK / "grid.csv").merge(pd.read_csv(WORK / "pop_cell.csv")[["cell_id", "pop_mean"]], on="cell_id", how="left") \
    .merge(pd.read_csv(WORK / "sdot_cell.csv"), on="cell_id", how="left")
sites, trees = pd.read_csv(OUT / "sites.csv"), pd.read_csv(OUT / "trees.csv")
third = "calm" if "바람" in (OUT / "indicator_choice.txt").read_text(encoding="utf-8").split("→")[1] else "no2"

m = folium.Map(location=[37.55, 126.99], zoom_start=11)


def cell_layer(name, col, color, show=False, q=None):
    fg = folium.FeatureGroup(name=name, show=show)
    d = g.dropna(subset=[col])
    lo, hi = d[col].quantile(0.05), d[col].quantile(0.95)
    if q is not None:
        d = d[d[col] >= d[col].quantile(q)]
    for r in d.itertuples():
        a = min(max((getattr(r, col) - lo) / (hi - lo or 1), 0), 1)
        folium.Rectangle([[r.lat - H[0], r.lon - H[1]], [r.lat + H[0], r.lon + H[1]]], weight=0,
                         fill=True, fill_color=color, fill_opacity=0.1 + 0.6 * a,
                         tooltip=f"{name}: {getattr(r, col):.2f}").add_to(fg)
    fg.add_to(m)


cell_layer("생활인구 상위 10%", "pop_mean", "#7b3294", show=True, q=0.9)
cell_layer("더위 (7~8월 12~17시 기온)", "heat", "#d7301f")
cell_layer("침수 연도 수", "flood_years", "#2171b5")
cell_layer({"calm": "바람 정체 (무풍 비율)", "no2": "대기질 (NO2)"}[third], third, "#238b45")

import geopandas as gpd
parks = gpd.read_file(ROOT / "data/raw/places/areas.shp").query("CATEGORY == '공원'")
folium.GeoJson(parks[["AREA_NM", "geometry"]], name="공원·광장 33곳 (121장소 영역)", show=False,
               style_function=lambda f: {"color": "#4d9221", "weight": 1, "fillOpacity": 0.15},
               tooltip=folium.GeoJsonTooltip(["AREA_NM"], labels=False)).add_to(m)

fg = folium.FeatureGroup(name="후보지 주변 나무", show=True)
for r in trees.itertuples():
    folium.CircleMarker([r.lat, r.lon], radius=2, color="#1a9850", fill=True, weight=0, fill_opacity=0.8,
                        tooltip=f"{r.site_id} {r.수종}").add_to(fg)
fg.add_to(m)
fg = folium.FeatureGroup(name="후보지 7곳", show=True)
for r in sites.itertuples():
    folium.Marker([r.lat, r.lon], tooltip=f"{r.site_id} {r.유형} · {r.자치구} {r.노선}",
                  popup=f"{r.site_id} {r.유형}<br>생활인구 {r.생활인구_시간평균:,}<br>나무 {r.나무수}그루").add_to(fg)
fg.add_to(m)
folium.LayerControl(collapsed=False).add_to(m)
m.save(OUT / "map.html")
print("→ out/map.html")
