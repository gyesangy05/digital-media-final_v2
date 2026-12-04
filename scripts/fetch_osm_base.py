"""오버레이 지도 배경: OpenStreetMap(Overpass)에서 서울 구 경계·물길·주요 도로 → data/raw/osm/*.gpkg

출처 표시 필요: © OpenStreetMap contributors (ODbL)
"""
import json
import time
import urllib.parse
import urllib.error
import urllib.request
from pathlib import Path
import geopandas as gpd
from shapely.geometry import LineString, Polygon
from shapely.ops import linemerge, polygonize, unary_union

OUT = Path(__file__).resolve().parents[1] / "data/raw/osm"
URLS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]   # 공용 서버가 자주 502를 내서 번갈아 3번씩 시도
AREA_DEF = 'area["name"="서울특별시"]["admin_level"="4"]->.s;'


def query(q):
    data = urllib.parse.urlencode({"data": f"[out:json][timeout:600][maxsize:1073741824];{AREA_DEF if "area.s" in q else ""}{q}out geom;"}).encode()
    for url in URLS * 3:
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "seoul-tree-overlay/1.0"})
            with urllib.request.urlopen(req, timeout=400) as r:
                return json.loads(r.read())["elements"]
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:   # 과부하면 HTML 오류 페이지가 옴
            print("실패", url, e)
            time.sleep(20)
    raise RuntimeError("Overpass 서버 모두 실패")


def line(el):
    return LineString([(p["lon"], p["lat"]) for p in el["geometry"]])


def area_geom(el):
    """way 또는 multipolygon relation → 면. relation은 outer 선을 이어 붙여 면을 만들고 inner를 뺌"""
    if el["type"] == "way":
        pts = [(p["lon"], p["lat"]) for p in el["geometry"]]
        return Polygon(pts) if len(pts) >= 4 and pts[0] == pts[-1] else None
    parts = {"outer": [], "inner": []}
    for m in el.get("members", []):
        if m["type"] == "way" and m.get("geometry") and m.get("role") in parts:
            parts[m["role"]].append(LineString([(p["lon"], p["lat"]) for p in m["geometry"]]))
    outer = unary_union(list(polygonize(linemerge(parts["outer"])))) if parts["outer"] else None
    if outer is None or outer.is_empty:
        return None
    if parts["inner"]:
        outer = outer.difference(unary_union(list(polygonize(linemerge(parts["inner"])))))
    return outer


def save(rows, name):
    g = gpd.GeoDataFrame(rows, crs=4326)
    g = g[g.geometry.notna() & ~g.geometry.is_empty]
    g.to_file(OUT / f"{name}.gpkg", driver="GPKG")
    print(name, len(g))
    return g


OUT.mkdir(parents=True, exist_ok=True)
LAYERS = {   # 이름: (Overpass 질의, 면 여부)
    "gu": ('rel(area.s)["boundary"="administrative"]["admin_level"="6"];', True),
    "water_ways": ('(way(area.s)["natural"="water"];way(area.s)["waterway"="riverbank"];);', True),
    "water_rels": ('(rel(area.s)["natural"="water"];rel(area.s)["waterway"="riverbank"];);', True),
    "waterways": ('way(area.s)["waterway"~"^(river|stream)$"];', False),
    "roads": ('way(area.s)["highway"~"^(motorway|trunk|primary|secondary)$"];', False),
    # 차량 통행량 추정용: 차가 다니는 모든 도로 + 차로 수 (service·골목 주차로는 제외)
    "roads_all": ('way(area.s)["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"];', False),
}
for name, (q, is_area) in LAYERS.items():
    if (OUT / f"{name}.gpkg").exists():   # 이미 받은 층은 건너뜀 (서버가 불안정해 여러 번 나눠 받음)
        continue
    g = save([{"name": e.get("tags", {}).get("name"), "kind": e.get("tags", {}).get("highway") or e.get("tags", {}).get("waterway"),
               "lanes": e.get("tags", {}).get("lanes"), "oneway": e.get("tags", {}).get("oneway"),
               "geometry": area_geom(e) if is_area else line(e)} for e in query(q)], name)
    if name == "gu":
        assert len(g) == 25, f"구 경계가 25개가 아님: {len(g)}"
