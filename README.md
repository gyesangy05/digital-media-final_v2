# 인공 가로수 후보지 선정 (태화 파트)

작업 배경과 결정 사항은 [HANDOFF.md](HANDOFF.md).

## 실행 순서 (Windows, 이 폴더에서)
```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python scripts\unpack_flood.py   # 상위 2차\ 폴더의 침수흔적도 zip → data/raw/flood/
.venv\Scripts\python scripts\build_grid.py     # → data/work/grid.csv, trees2026.csv
```
- 2026 가로수 원본은 `../../1차/2026 서울시 가로수 위치정보.xlsx` 에서 읽는다.
- `data/raw/`, `data/work/` 는 커밋하지 않는다 (용량·공공누리 4유형).

## 실시간 도시데이터 수집 (GitHub Actions)
`.github/workflows/citydata.yml` 이 매시 5분에 121장소를 호출해 `data/citydata/YYYY-MM.csv` 에 쌓는다.
저장소 Settings → Secrets and variables → Actions 에 `SEOUL_KEY` (서울 열린데이터광장 인증키)를 등록해야 돈다.
