"""발표용 분해 오버레이 다이어그램 → out/overlay/exploded.svg (레이어 나뉜 SVG)
+ 층마다 따로: out/overlay/layers/NN_이름_기울임.svg (exploded 와 같은 판), NN_이름_평면.svg (A3 평면)

서울 전체 지표 층을 비스듬히 눕혀 위아래로 띄워 쌓음. 위에서 아래 순서:
인구 상위 10% → 차량 통행량 → 폭염 심한 곳 → 침수 잦은 곳 → 동물 서식 가치 → 가로수 밀도 → 후보지 7곳(합친 지도)
- 사각 격자 대신 50m 래스터를 가우시안 블러해 둥근 면으로 그림
- 지표는 서울 전체를 덮는 250m 격자로 다시 계산 (선정용 grid.csv 는 나무 있는 격자만 있음)
- 차량 통행량 = 격자 안 하루 차량 주행거리 (prep_traffic.py: 교통량 지점 139곳 실측 + OSM 도로 등급·차로 수)
- 인구 = 생활인구(OA-22784)와 유동인구(체류 30분 미만, OA-22892) 백분위 평균 (select_sites.py 와 같음)
- 레이어 = 최상위 <g id="이름">. 일러스트레이터에서는 이름 붙은 그룹, Inkscape 에서는 실제 레이어로 열림
출처: 서울시 가로수·공원수목·생태현황도·침수흔적도·S-DoT·생활인구·체류인구·교통량, © OpenStreetMap contributors
주의: 2026 가로수 가공 결과가 들어가므로 공개 배포하지 않는다 (공공누리 4유형).
"""
from html import escape
from pathlib import Path
import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

ROOT = Path(__file__).resolve().parents[1]
WORK, OUT, OSM = ROOT / "data/work", ROOT / "out", ROOT / "data/raw/osm"
CELL, W, H, M = 250, 420, 297, 12          # 격자(m), A3(mm), 여백(mm)
LEGEND_W = 95                               # Map 기본 여백 계산용(mm)
FONT = "Malgun Gothic, sans-serif"

# ---------- 데이터 ----------
gu = gpd.read_file(OSM / "gu.gpkg").to_crs(5179)
water = pd.concat([gpd.read_file(OSM / f).to_crs(5179) for f in ["water_ways.gpkg", "water_rels.gpkg"]])
roads = gpd.read_file(OSM / "roads.gpkg").to_crs(5179)
seoul = gu.union_all()

# 서울 전체 250m 격자
x0, y0, x1, y1 = (np.array(seoul.bounds) // CELL * CELL).astype(int)
xs, ys = np.meshgrid(np.arange(x0, x1 + CELL, CELL), np.arange(y0, y1 + CELL, CELL))
cells = gpd.GeoDataFrame({"cell_id": [f"{x // CELL}_{y // CELL}" for x, y in zip(xs.ravel(), ys.ravel())]},
                         geometry=[box(x, y, x + CELL, y + CELL) for x, y in zip(xs.ravel(), ys.ravel())], crs=5179)
cells = cells[cells.intersects(seoul)].reset_index(drop=True)

hits = []   # 침수: 격자마다 침수 폴리곤이 걸친 연도 수 (build_grid.py 와 같은 방식)
for d in sorted((ROOT / "data/raw/flood").iterdir()):
    f = gpd.read_file(next(d.glob("*.shp")), columns=[]).to_crs(5179)
    f = f[f.geometry.notna()].assign(geometry=lambda x: x.geometry.make_valid())
    hits.append(gpd.sjoin(cells, f, predicate="intersects")[["cell_id"]].drop_duplicates().assign(year=d.name))
cells["flood"] = cells.cell_id.map(pd.concat(hits).groupby("cell_id").year.nunique()).fillna(0)

sensor = pd.read_csv(WORK / "sdot_sensor.csv")   # prep_sdot.py 결과 (오류값·고장·공원 센서 정리됨)
ctr = cells.assign(geometry=cells.centroid)
sv = sensor[sensor.heat.notna()]   # 더위: 1km 안 가장 가까운 센서 값 (prep_sdot.py 와 같은 방식)
sg = gpd.GeoDataFrame(sv[["heat"]], geometry=gpd.points_from_xy(sv.lon, sv.lat), crs=4326).to_crs(5179)
j = gpd.sjoin_nearest(ctr[["geometry"]], sg, max_distance=1000)
cells["heat"] = j[~j.index.duplicated()].heat.reindex(cells.index)
cells["traffic"] = cells.cell_id.map(pd.read_csv(WORK / "traffic_cell.csv").set_index("cell_id").traffic).fillna(0)   # 차도 없는 격자 = 0
# 인구: 생활인구·유동인구 백분위 평균 (값 없는 격자 = 비식별 3명 미만 → 0)
for c, f in [("pop_mean", "pop_cell.csv"), ("flow_mean", "flow_cell.csv")]:
    cells[c] = cells.cell_id.map(pd.read_csv(WORK / f).set_index("cell_id")[c]).fillna(0)
cells["pop"] = (cells.pop_mean.rank(pct=True) + cells.flow_mean.rank(pct=True)) / 2

a = pd.read_csv(WORK / "alltrees.csv", low_memory=False).dropna(subset=["lon", "lat"])   # 좌표 없는 행 제외
t26 = gpd.GeoDataFrame(a[["src"]], geometry=gpd.points_from_xy(a.lon, a.lat), crs=4326).to_crs(5179)
sites = pd.read_csv(OUT / "sites.csv")
sg = gpd.GeoDataFrame(sites, geometry=gpd.points_from_xy(sites.lon, sites.lat), crs=4326).to_crs(5179)


# ---------- 부드러운 면: 50m 래스터 → 가우시안 블러 → 등치선 면 (사각 픽셀 대신) ----------
FINE, UP = 50, CELL // 50
nx, ny = (x1 + CELL - x0) // FINE, (y1 + CELL - y0) // FINE


def blur(a, sigma_m):
    """NaN 무시 가우시안 블러 (값 있는 곳 가중 평균). 분리형 1D 합성곱"""
    r = int(3 * sigma_m / FINE)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) * FINE / sigma_m) ** 2)
    conv = lambda v: np.apply_along_axis(lambda row: np.convolve(row, k, "same"), 1,
                                         np.apply_along_axis(lambda col: np.convolve(col, k, "same"), 0, v))
    w = ~np.isnan(a)
    return conv(np.where(w, a, 0)) / np.maximum(conv(w.astype(float)), 1e-9)


def cell_raster(col):
    """250m 격자 값 → 50m 래스터 (부모 격자 값 복사)"""
    a = np.full(((y1 + CELL - y0) // CELL, (x1 + CELL - x0) // CELL), np.nan)
    ij = cells.cell_id.str.split("_", expand=True).astype(int)
    a[ij[1] - y0 // CELL, ij[0] - x0 // CELL] = cells[col].values
    return np.kron(a, np.ones((UP, UP)))


def point_raster(pts):
    ix = ((pts.x - x0) // FINE).astype(int)
    iy = ((pts.y - y0) // FINE).astype(int)
    ok = (ix >= 0) & (ix < nx) & (iy >= 0) & (iy < ny)
    a = np.zeros((ny, nx))
    np.add.at(a, (iy[ok], ix[ok]), 1)
    return a


def area(mask):
    """True 칸 → 둥근 면 (서울 경계로 자름)"""
    iy, ix = np.nonzero(mask)
    if not len(ix):
        return None
    import shapely
    g = shapely.coverage_union_all(shapely.box(x0 + ix * FINE, y0 + iy * FINE, x0 + (ix + 1) * FINE, y0 + (iy + 1) * FINE))
    return g.buffer(FINE, quad_segs=6).buffer(-FINE * 1.5, quad_segs=6).buffer(FINE * 0.5, quad_segs=6) \
        .simplify(FINE * 0.3).intersection(seoul)


def bands(a, levels):
    """levels 이상인 곳마다 면 하나 (아래 단계일수록 넓음)"""
    return [area(a >= lv) for lv in levels]


TREE_STEPS = 12


def density_bands(pts):
    d = blur(point_raster(pts), 150)
    lv = np.quantile(d[d > 0.05], np.linspace(0.08, 0.97, TREE_STEPS))   # 나무 있는 곳 기준 분위수, 단계를 잘게 나눠 부드럽게
    return bands(d, lv)


SMOOTH = 200   # 지표 블러 반경(m)
smooth = {c: blur(cell_raster(c), SMOOTH) for c in ["flood", "heat", "traffic", "pop"]}
for c in ["heat"]:   # 센서 1km 밖(값 없음)은 비워 둠. 경계도 부드럽게: 값 있는 비율을 블러해 절반 미만이면 비움
    cov = blur((~np.isnan(cell_raster(c))).astype(float), SMOOTH)
    smooth[c][cov < 0.5] = np.nan
# 상위 10%는 부드럽게 만든 면 기준으로 다시 잡음 (서울 안 값 있는 곳의 90분위, 침수는 침수된 곳 중)
inside = cell_raster("pop") * 0 == 0   # 서울 격자가 있는 칸
sthr = {}
for c in ["flood", "heat", "traffic"]:
    v = smooth[c][inside & ~np.isnan(smooth[c])]
    sthr[c] = np.quantile(v[v > 0.05] if c == "flood" else v, 0.9)
flood_thr, heat_thr, traffic_thr = sthr["flood"], sthr["heat"], sthr["traffic"]
pop_s_thr = np.quantile(smooth["pop"][inside & ~np.isnan(smooth["pop"])], 0.9)   # 지도용 인구 상위 10% (평활 면 기준)
geo = {
    "tree26": density_bands(t26.geometry),
    "flood_top": area(smooth["flood"] >= flood_thr), "heat_top": area(smooth["heat"] >= heat_thr),
    "traffic_top": area(smooth["traffic"] >= traffic_thr), "pop_top": area(smooth["pop"] >= pop_s_thr),
}

# 동물 서식 가치: 서울시 생태현황도(비오톱) 2025 평가등급 1·2등급 (1등급 = 보전 가치 가장 높음)
bio = gpd.read_file(ROOT / "data/raw/biotope/UPIS_BIOTOP_TYP_2025.shp", columns=["평가등급"]).to_crs(5179)
geo["bio1"] = bio[bio["평가등급"] == "1등급"].union_all().simplify(5)
geo["bio2"] = bio[bio["평가등급"] == "2등급"].union_all().simplify(5)

def ramp(stops, n):
    """hex 색 여러 개 사이를 n 단계로 고르게 보간"""
    rgb = np.array([[int(c[i:i + 2], 16) for i in (1, 3, 5)] for c in stops], float)
    t = np.linspace(0, len(stops) - 1, n)
    return ["#%02x%02x%02x" % tuple(np.round([np.interp(v, range(len(stops)), rgb[:, k]) for k in range(3)]).astype(int)) for v in t]


GREEN = ramp(["#eef7e6", "#a6d98f", "#41ab5d", "#0b5a2a"], TREE_STEPS)   # 듬성 → 촘촘
assert len(GREEN) == TREE_STEPS and GREEN[0] == "#eef7e6"


# ---------- SVG ----------
class Map:
    def __init__(self, bounds):
        bx0, by0, bx1, by1 = bounds
        aw, ah = W - 2 * M - LEGEND_W, H - 2 * M
        self.s = min(aw / (bx1 - bx0), ah / (by1 - by0))            # mm / m
        self.ox = M + (aw - (bx1 - bx0) * self.s) / 2 - bx0 * self.s
        self.oy = M + (ah + (by1 - by0) * self.s) / 2 + by0 * self.s
        self.clip = box(*bounds)
        self.layers = []

    def pt(self, x, y):
        return self.ox + x * self.s, self.oy - y * self.s

    def xy(self, x, y):
        return "%.2f,%.2f" % self.pt(x, y)

    def d(self, g):
        """shapely → SVG path d"""
        if g is None or g.is_empty:
            return ""
        t = g.geom_type
        if t in ("Polygon",):
            return "".join("M" + " L".join(self.xy(*c) for c in r.coords) + "Z" for r in [g.exterior, *g.interiors])
        if t == "LineString":
            return "M" + " L".join(self.xy(*c) for c in g.coords)
        if t.startswith("Multi") or t == "GeometryCollection":
            return "".join(self.d(p) for p in g.geoms if p.geom_type != "Point")
        return ""

    def layer(self, name, items, visible=True):
        style = "" if visible else ' style="display:none"'
        self.layers.append(f'<g id="{escape(name)}" inkscape:groupmode="layer" inkscape:label="{escape(name)}"{style}>\n'
                           + "\n".join(i for i in items if i) + "\n</g>")

    def paths(self, geoms, fill="none", stroke="none", sw=0.2, op=1.0):
        geoms = [g.intersection(self.clip) for g in geoms if g is not None and g.intersects(self.clip)]
        d = "".join(self.d(g) for g in geoms)
        return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" fill-opacity="{op}" fill-rule="evenodd"/>' if d else ""

    def dots(self, pts, color, r):
        pts = pts[pts.within(self.clip)]
        return "".join(f'<circle cx="{self.ox + p.x * self.s:.2f}" cy="{self.oy - p.y * self.s:.2f}" r="{r}" fill="{color}"/>' for p in pts)

    def text(self, x, y, s, size=3.5, anchor="start", weight="normal", fill="#222"):
        return (f'<text x="{x:.2f}" y="{y:.2f}" font-family="{FONT}" font-size="{size}" text-anchor="{anchor}" '
                f'font-weight="{weight}" fill="{fill}">{escape(str(s))}</text>')

    def save(self, path, title, w=W, h=H):
        svg = (f'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" '
               f'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="{w}mm" height="{h}mm" viewBox="0 0 {w} {h}">\n'
               f'<title>{escape(title)}</title>\n<defs>{"".join(getattr(self, "defs", []))}</defs>\n'
               f'<rect id="바탕" width="{w}" height="{h}" fill="#ffffff"/>\n'
               + "\n".join(self.layers) + "\n</svg>\n")
        path.write_text(svg, encoding="utf-8")
        print("→", path.relative_to(ROOT), f"{path.stat().st_size / 1e6:.1f}MB")


(OUT / "overlay").mkdir(exist_ok=True)


# ---------- 분해 아이소 다이어그램: 층을 비스듬히 눕혀 위아래로 띄워 쌓음 → out/overlay/exploded.svg ----------
ROT, SQ = np.radians(30), 0.55      # 평면 회전각, 세로 눌림 비율
DW, LABEL_W = 420, 120               # 용지 폭, 왼쪽 라벨 칸 폭(mm)
cx0, cy0 = seoul.centroid.x, seoul.centroid.y


def axo(x, y):
    dx, dy = x - cx0, y - cy0
    return dx * np.cos(ROT) - dy * np.sin(ROT), (dx * np.sin(ROT) + dy * np.cos(ROT)) * SQ


ring = np.array(seoul.simplify(200).exterior.coords)
rx, ry = axo(ring[:, 0], ring[:, 1])
SCALE = (DW - LABEL_W - 25) / (rx.max() - rx.min())          # mm / m
PLATE_H = (ry.max() - ry.min()) * SCALE
GAP = PLATE_H * 0.72                 # 층 간격: 판이 조금만 겹치게


class Axo(Map):
    """한 층: 판의 맨 위가 page y = top"""
    def __init__(self, top):
        self.s, self.clip, self.layers = SCALE, box(*seoul.bounds), []
        self.ox = LABEL_W + 10 - rx.min() * SCALE
        self.oy = top + ry.max() * SCALE

    def pt(self, x, y):
        X, Y = axo(x, y)
        return self.ox + X * self.s, self.oy - Y * self.s


S = lambda g, tol=30: None if g is None else g.simplify(tol)   # 작게 그리므로 단순화해 파일 크기 줄임
plate_g, water_g = S(seoul, 60), S(water.union_all().intersection(seoul), 40)
LEVELS = [   # (라벨, 설명, 그릴 것, 기준 면) — 위에서 아래 순서
    ("인구 상위 10%", "생활인구+유동인구(체류 30분 미만) 백분위 평균 · 점 = 후보지",
     lambda a: [a.paths([S(geo["pop_top"])], fill="#ffb347", op=0.75)], geo["pop_top"]),
    ("차량 통행량", "하루 차량 주행거리 상위 10% (교통량 지점 139곳 + 도로 등급·차로 수 추정)",
     lambda a: [a.paths([S(geo["traffic_top"])], fill="#525252", op=0.8)], geo["traffic_top"]),
    ("폭염 심한 곳", f"7~8월 12~17시 {heat_thr:.1f}℃ 이상 (상위 10%)",
     lambda a: [a.paths([S(geo["heat_top"])], fill="#de2d26", op=0.8)], geo["heat_top"]),
    ("침수 잦은 곳", "2010~2025 침수 연도 수 상위 10%",
     lambda a: [a.paths([S(geo["flood_top"])], fill="#2171b5", op=0.8)], geo["flood_top"]),
    ("동물 서식 가치", "생태현황도(2025) 비오톱 1·2등급",
     lambda a: [a.paths([S(geo["bio2"])], fill="#b8a46a", op=0.8), a.paths([S(geo["bio1"])], fill="#7a6a2e", op=0.85)], geo["bio1"]),
    ("가로수", "2026 가로수+공원수목 밀도 (진할수록 촘촘)",
     lambda a: [a.paths([S(g, 20)], fill=GREEN[k], op=1) for k, g in enumerate(geo["tree26"])], geo["tree26"][TREE_STEPS // 2]),
]
tops = [45 + i * GAP for i in range(len(LEVELS) + 1)]
DH = int(tops[-1] + PLATE_H + 25)


def site_marks(a):
    items = []
    for r in sg.itertuples():
        x, y = a.pt(r.geometry.x, r.geometry.y)
        items += [f'<circle cx="{x:.2f}" cy="{y:.2f}" r="1.6" fill="#000" stroke="#fff" stroke-width="0.4"/>',
                  a.text(x + 2.5, y - 1.5, f"{r.자치구} {r.노선}", 3.2, weight="bold")]
    return items


def leader(a, label, desc, g):
    """왼쪽 라벨 → 층 위 한 점으로 가는 가로선. 높이는 판 가운데로 고정해 라벨끼리 안 겹치게"""
    y = a.oy - (ry.max() + ry.min()) / 2 * SCALE
    x = a.ox + (rx.min() + (rx.max() - rx.min()) * 0.3) * SCALE
    return [f'<line x1="15" y1="{y:.2f}" x2="{x:.2f}" y2="{y:.2f}" stroke="#222" stroke-width="0.35"/>',
            f'<circle cx="{x:.2f}" cy="{y:.2f}" r="1.1" fill="#222"/>',
            a.text(15, y - 2, label, 5.2, weight="bold"), a.text(15, y + 4.5, desc, 3.2, fill="#555")]


def group(name, items):
    return f'<g id="{escape(name)}" inkscape:groupmode="layer" inkscape:label="{escape(name)}">\n{"".join(i for i in items if i)}\n</g>'


d = Axo(0)
layers = [group("제목", [d.text(15, 20, "인공 가로수 후보지 · 서울 오버레이", 9, weight="bold"),
                       d.text(15, 28, "지표는 250m 격자를 부드럽게 보간 · 출처: 서울시 가로수·생태현황도·침수흔적도·S-DoT·생활인구·체류인구(KT), "
                                      "© OpenStreetMap contributors", 3, fill="#777")])]
# 맨 아래 합친 지도부터 그려야 위 층이 아래 층을 덮음. 합친 지도는 배경 + 후보지 7곳(반경 300m)만 한 색으로
SITE_COLOR = "#1b7f3b"
roads_g, gu_g = S(roads.geometry.union_all().intersection(seoul), 40), S(gu.geometry.boundary.union_all(), 40)


def comp_items(a):
    out = [a.paths([plate_g], fill="#f7f7f5", stroke="#999", sw=0.3), a.paths([water_g], fill="#cfe3f3"),
           a.paths([roads_g], stroke="#d5d5d5", sw=0.15), a.paths([gu_g], stroke="#bbb", sw=0.2),
           a.paths([r.geometry.buffer(300) for r in sg.itertuples()], fill=SITE_COLOR, stroke=SITE_COLOR, sw=0.3)]
    for r in sg.itertuples():
        x, y = a.pt(r.geometry.x, r.geometry.y)
        out.append(a.text(x + 2.5, y - 1.5, f"{r.자치구} {r.노선}", 3.2, weight="bold"))
    return out


COMP = ("후보지 7곳", "나무 집계 범위(반경 300m) · 한강·도로·자치구 경계")
plate_items = lambda a, i, fn: [a.paths([plate_g], fill="none", stroke="#c8c8c8", sw=0.3)] + fn(a) + (site_marks(a) if i == 0 else [])
layers.append(group("합친 지도", comp_items(Axo(tops[-1])) + leader(Axo(tops[-1]), *COMP, seoul)))
for i in reversed(range(len(LEVELS))):
    label, desc, fn, g = LEVELS[i]
    a = Axo(tops[i])
    layers.append(group(label, plate_items(a, i, fn) + leader(a, label, desc, g)))
guides = []   # 점선 안내선: 판의 왼쪽·오른쪽 끝을 맨 위 층부터 맨 아래 층까지 잇기
for v in (ring[rx.argmin()], ring[rx.argmax()]):
    (gx, gy0), (_, gy1) = Axo(tops[0]).pt(*v), Axo(tops[-1]).pt(*v)
    guides.append(f'<line x1="{gx:.2f}" y1="{gy0:.2f}" x2="{gx:.2f}" y2="{gy1:.2f}" stroke="#333" stroke-width="0.3" stroke-dasharray="2,1.6"/>')
layers.insert(1, group("안내선", guides))
d.layers = layers
d.save(OUT / "overlay/exploded.svg", "분해 오버레이 다이어그램", DW, DH)

# 층마다 따로: 기울인 판 하나(exploded 와 같은 모양) + 평면(A3 가로, 오른쪽에 제목)
LD = OUT / "overlay/layers"
LD.mkdir(exist_ok=True)
SRC = "출처: 서울시 가로수·생태현황도·침수흔적도·S-DoT·생활인구·체류인구(KT), © OpenStreetMap contributors"
singles = [(label, desc, (lambda i, fn: lambda a: plate_items(a, i, fn))(i, fn)) for i, (label, desc, fn, _) in enumerate(LEVELS)]
for n, (label, desc, body) in enumerate(singles + [(*COMP, comp_items)], 1):
    stem = f"{n:02d}_{label.replace(' ', '_').replace('%', '')}"
    a = Axo(15)
    a.layers = [group(label, body(a) + leader(a, label, desc, None)), group("출처", [a.text(15, PLATE_H + 30, SRC, 2.6, fill="#777")])]
    a.save(LD / f"{stem}_기울임.svg", label, DW, int(PLATE_H + 36))
    m = Map(seoul.bounds)
    x = W - LEGEND_W + 2
    m.layers = [group(label, body(m)), group("제목", [m.text(x, M + 6, label, 7, weight="bold"), m.text(x, M + 14, desc, 3.2, fill="#555"),
                                                    m.text(x, H - M, SRC, 2.2, fill="#777")])]
    m.save(LD / f"{stem}_평면.svg", label)
