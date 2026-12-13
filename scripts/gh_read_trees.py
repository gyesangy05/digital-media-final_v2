#! python3
# 인공 가로수 — CSV 읽기 (Grasshopper Python 3 Script 컴포넌트용, SDK 모드)
# 형태는 팀이 직접 만들고, 이 컴포넌트는 나무 데이터만 꺼내 준다 (2026-12-13 결정).
#
# 입력  csv_path : out/trees_2012매칭.csv 경로 (http 주소도 됨)  — str
#       csv_text : 경로가 없을 때 쓰는 내장 CSV 텍스트 (패널 등)      — str
#       site     : 후보지 ID, 예 "S1"                               — str
#       shrubs   : 뺄 관목 수종 이름 (비우면 SHRUBS 기본값)          — list[str]
# 출력  pts      : 나무 위치 Point3d (설치 지점 = 원점, 문서 단위)
#       height   : 수고 (문서 단위)
#       spacing  : 같은 후보지에서 출력된 나무끼리 가장 가까운 다른 나무까지 거리 (문서 단위)
#       species  : 수종 이름
#       crown    : 수관너비 (문서 단위)
#       dbh      : 흉고지름 (cm, 단위 환산 안 함)
#       ids      : tree_id
#       info     : 읽은 곳, 나무 수, 뺀 나무 수
# 모든 출력은 같은 순서의 평평한 리스트. 값이 없으면 None
import csv, io, math, os
import Rhino
import Rhino.Geometry as rg
import Grasshopper

SHRUBS = ["무궁화", "라일락", "낙상홍", "선주목", "반송"]


class MyComponent(Grasshopper.Kernel.GH_ScriptInstance):
    def RunScript(self, csv_path: str, csv_text: str, site: str, shrubs: list):
        site = (site or "S1").strip()
        skip = set(shrubs) if shrubs else set(SHRUBS)
        doc = Rhino.RhinoDoc.ActiveDoc
        u = Rhino.RhinoMath.UnitScale(Rhino.UnitSystem.Meters, doc.ModelUnitSystem) if doc else 1.0   # CSV는 m

        p = (csv_path or "").strip().strip('"')
        if p.lower().startswith(("http://", "https://")):
            import urllib.request
            with urllib.request.urlopen(p, timeout=15) as r:
                text, src = r.read().decode("utf-8-sig"), "웹: " + p
        elif p and os.path.isfile(p):
            with open(p, encoding="utf-8-sig") as f:
                text, src = f.read(), "파일: " + p
        elif csv_text:
            text, src = csv_text.lstrip("﻿"), "내장 데이터"
        else:
            raise ValueError("CSV 없음: csv_path 또는 csv_text를 넣어 주세요")

        def num(v):
            try:
                return float(v)
            except (TypeError, ValueError):
                return None

        rows = [r for r in csv.DictReader(io.StringIO(text)) if r["site_id"] == site]
        keep = [r for r in rows if r["수종"] not in skip]
        if not rows:
            raise ValueError(f"site '{site}' 나무가 없음")
        xy = [(float(r["x_m"]), float(r["y_m"])) for r in keep]
        gap = [min((math.hypot(x - a, y - b) for j, (a, b) in enumerate(xy) if j != i), default=None) for i, (x, y) in enumerate(xy)]

        sc = lambda v: None if v is None else v * u
        pts = [rg.Point3d(x * u, y * u, 0) for x, y in xy]
        height = [sc(num(r["수고_m"])) for r in keep]
        spacing = [sc(g) for g in gap]
        species = [r["수종"] for r in keep]
        crown = [sc(num(r["수관너비_m"])) for r in keep]
        dbh = [num(r["흉고지름_cm"]) for r in keep]
        ids = [r["tree_id"] for r in keep]
        info = f"{src} | {site}: 나무 {len(keep)}그루 (관목 {len(rows) - len(keep)}그루 뺌: {', '.join(sorted(skip))}) | 단위 m→문서 ×{u:g}"
        return pts, height, spacing, species, crown, dbh, ids, info

