"""서울시 교통량 지점 139곳(SpotInfo) + 시간별 교통량(VolInfo) → data/work/traffic_spot.csv

- 평일 하루 + 주말 하루의 24시간 합 = 일 교통량, 두 날 평균을 지점 값으로 씀
- 차로 수 = 방향(io_type)별 가장 큰 lane_num 의 합 (측정한 차로 수)
- 좌표 grs80tm = EPSG:5181
"""
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pandas as pd

sys.path.insert(0, str(Path(__file__).parent))
from fetch_seoul_api import key

ROOT = Path(__file__).resolve().parents[1]
DAYS = ["20261118", "20261121"]   # 수요일, 토요일
K = key()


def get(path):
    for _ in range(3):
        try:
            with urllib.request.urlopen(f"http://openapi.seoul.go.kr:8088/{K}/xml/{path}", timeout=30) as r:
                return r.read().decode("utf-8")
        except OSError:
            pass
    return ""


spots = pd.DataFrame(re.findall(r"<spot_num>(.*?)</spot_num><spot_nm>(.*?)</spot_nm><grs80tm_x>(.*?)</grs80tm_x><grs80tm_y>(.*?)</grs80tm_y>",
                                get("SpotInfo/1/1000/")), columns=["spot_num", "spot_nm", "x", "y"])
assert len(spots) > 100, len(spots)
jobs = [(s, d, f"{h:02d}") for s in spots.spot_num for d in DAYS for h in range(24)]


def vol(job):
    s, d, h = job
    rows = re.findall(r"<io_type>(\d)</io_type><lane_num>(\d+)</lane_num><vol>(\d+)</vol>", get(f"VolInfo/1/100/{s}/{d}/{h}/"))
    return [(s, d, h, int(io), int(ln), int(v)) for io, ln, v in rows]


with ThreadPoolExecutor(8) as ex:
    v = pd.DataFrame([r for rows in ex.map(vol, jobs) for r in rows], columns=["spot_num", "ymd", "hh", "io", "lane", "vol"])
print(f"호출 {len(jobs)}회, 행 {len(v):,}", file=sys.stderr)
hours = v.groupby(["spot_num", "ymd"]).hh.nunique()
daily = v.groupby(["spot_num", "ymd"]).vol.sum()[hours == 24].groupby("spot_num").mean().rename("vol_day")   # 24시간 다 있는 날만
lanes = v.groupby(["spot_num", "io"]).lane.max().groupby("spot_num").sum().rename("lanes")
out = spots.merge(daily, on="spot_num", how="left").merge(lanes, on="spot_num", how="left")
out.to_csv(ROOT / "data/work/traffic_spot.csv", index=False, encoding="utf-8-sig")
print(f"지점 {len(out)}곳 중 일 교통량 있는 곳 {out.vol_day.notna().sum()}곳")
print(out.vol_day.describe().round(0))
