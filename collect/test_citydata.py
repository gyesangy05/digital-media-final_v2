from citydata import parse

SAMPLE = ("<Map><SeoulRtd.citydata_ppltn><AREA_NM>광화문·덕수궁</AREA_NM><AREA_CD>POI009</AREA_CD>"
          "<AREA_CONGEST_LVL>보통</AREA_CONGEST_LVL><AREA_PPLTN_MIN>42000</AREA_PPLTN_MIN>"
          "<AREA_PPLTN_MAX>44000</AREA_PPLTN_MAX><RESNT_PPLTN_RATE>50.7</RESNT_PPLTN_RATE>"
          "<NON_RESNT_PPLTN_RATE>49.3</NON_RESNT_PPLTN_RATE><PPLTN_TIME>2026-12-01 14:45</PPLTN_TIME>"
          "</SeoulRtd.citydata_ppltn><RESULT><RESULT.CODE>INFO-000</RESULT.CODE></RESULT></Map>")
r = parse(SAMPLE)
assert r["AREA_CD"] == "POI009" and r["AREA_PPLTN_MAX"] == "44000" and r["PPLTN_TIME"].startswith("2026"), r
assert parse("<Map><RESULT><RESULT.CODE>INFO-200</RESULT.CODE></RESULT></Map>") is None
print("ok")
