"""서울 실시간 도시데이터(OA-21285) 인구 현황을 1회 수집해 data/citydata/YYYY-MM.csv 에 덧붙인다.

- 한 번에 1장소만 호출 가능 → POI001~POI160 을 차례로 호출, 없는 코드는 건너뜀
- 키: 환경변수 SEOUL_KEY (GitHub Secrets). 저장소에 키를 넣지 않는다.
"""
import csv, os, sys, time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.request import urlopen

KST = timezone(timedelta(hours=9))
OUT_DIR = Path(__file__).resolve().parents[1] / "data/citydata"
FIELDS = ["collected_at", "AREA_CD", "AREA_NM", "PPLTN_TIME", "AREA_PPLTN_MIN",
          "AREA_PPLTN_MAX", "AREA_CONGEST_LVL", "RESNT_PPLTN_RATE", "NON_RESNT_PPLTN_RATE"]


def parse(xml_text):
    """응답 XML → 행 dict, 장소가 없으면 None."""
    node = ET.fromstring(xml_text).find("SeoulRtd.citydata_ppltn")
    if node is None:
        return None
    return {f: (node.findtext(f) or "") for f in FIELDS[1:]}


def fetch(key, code):
    url = f"http://openapi.seoul.go.kr:8088/{key}/xml/citydata_ppltn/1/5/{code}"
    for attempt in range(3):
        try:
            with urlopen(url, timeout=20) as r:
                return parse(r.read().decode("utf-8"))
        except Exception as e:  # 네트워크 일시 오류는 재시도, 끝내 실패하면 그 장소만 빠짐
            err = e
            time.sleep(2)
    print(f"{code}: {err}", file=sys.stderr)
    return None


def main():
    key = os.environ.get("SEOUL_KEY")
    if not key:
        sys.exit("SEOUL_KEY 환경변수가 없습니다.")
    now = datetime.now(KST)
    rows = []
    for i in range(1, 161):  # 코드가 띄엄띄엄 130번을 넘음 (POI131 숭례문)
        row = fetch(key, f"POI{i:03d}")
        if row:
            rows.append({"collected_at": now.strftime("%Y-%m-%d %H:%M"), **row})
    if not rows:
        sys.exit("수집된 장소가 없습니다 (키 또는 서버 확인).")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out = OUT_DIR / f"{now:%Y-%m}.csv"
    new = not out.exists()
    with out.open("a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, FIELDS)
        if new:
            w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)}곳 → {out.name}")


if __name__ == "__main__":
    main()
