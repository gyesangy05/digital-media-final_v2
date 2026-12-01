"""서울 열린데이터광장 Open API 를 1000건씩 끝까지 받아 CSV 로 저장한다.

사용: python scripts/fetch_seoul_api.py <서비스명> <출력.csv> [위치인자...]
  예) 2012 가로수(OA-1325): 구마다 따로 호출해야 함 → --per-gu 옵션
      python scripts/fetch_seoul_api.py GeoInfoOfRoadsideTreeW data/raw/trees2012/trees2012.csv --per-gu
키: 저장소 루트 .env 의 SEOUL_KEY=... (커밋 금지, .gitignore 에 있음) 또는 환경변수 SEOUL_KEY
"""
import csv, json, os, sys, time
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
GU = "강남구 강동구 강북구 강서구 관악구 광진구 구로구 금천구 노원구 도봉구 동대문구 동작구 마포구 서대문구 서초구 성동구 성북구 송파구 양천구 영등포구 용산구 은평구 종로구 중구 중랑구".split()


def key():
    k = os.environ.get("SEOUL_KEY")
    env = ROOT / ".env"
    if not k and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("SEOUL_KEY="):
                k = line.split("=", 1)[1].strip()
    if not k:
        sys.exit("SEOUL_KEY 가 없습니다 (.env 또는 환경변수).")
    return k


def page(k, service, start, end, extra):
    path = "/".join(quote(str(x)) for x in [k, "json", service, start, end, *extra])
    for attempt in range(4):
        try:
            with urlopen(f"http://openapi.seoul.go.kr:8088/{path}", timeout=60) as r:
                body = json.loads(r.read().decode("utf-8"))
            break
        except Exception as e:
            if attempt == 3:
                raise
            time.sleep(3)
    block = body.get(service)
    if not block:  # 데이터 없음(INFO-200) 또는 오류
        res = body.get("RESULT", {})
        if res.get("CODE") == "INFO-200":
            return 0, []
        sys.exit(f"{service} {extra}: {res}")
    return block["list_total_count"], block.get("row", [])


def fetch_all(k, service, extra):
    total, rows = page(k, service, 1, 1000, extra)
    for s in range(1001, total + 1, 1000):
        rows += page(k, service, s, min(s + 999, total), extra)[1]
    assert len(rows) == total, f"{extra}: {len(rows)} / {total}"
    return rows


def main():
    args = [a for a in sys.argv[1:] if a != "--per-gu"]
    service, out, extra = args[0], Path(args[1]), args[2:]
    k = key()
    rows = []
    for gu in (GU if "--per-gu" in sys.argv else [None]):
        part = fetch_all(k, service, extra + ([gu] if gu else []))
        print(gu or service, len(part))
        rows += part
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print(f"{len(rows):,}건 → {out}")


if __name__ == "__main__":
    main()
