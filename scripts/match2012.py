import pandas as pd, numpy as np, sys
from scipy.spatial import cKDTree
from scipy.optimize import linear_sum_assignment
import glob, unicodedata
from pathlib import Path
REPO=str(Path(__file__).resolve().parents[1]/'out')+'/'
SRC=[f for f in glob.glob(REPO+'*.zip') if unicodedata.normalize('NFC',f).endswith('서울시 가로수 위치 정보.csv.zip')][0]   # 파일 이름이 NFD로 커밋돼 있음
d=pd.read_csv(SRC,encoding='utf-8-sig',low_memory=False)
d=d[d.SRC==2012].dropna(subset=['lon','lat']).reset_index(drop=True)
for c in ['THT_HG','BHT_DM','WTRTB_BT']: d[c]=pd.to_numeric(d[c],errors='coerce')
# 이상값은 빈칸 처리
d.loc[~d.THT_HG.between(1,30),'THT_HG']=np.nan
d.loc[~d.WTRTB_BT.between(0.5,20),'WTRTB_BT']=np.nan
d.loc[~d.BHT_DM.between(1,100),'BHT_DM']=np.nan
def n(s):
    s=str(s)
    if '은행' in s: return '은행나무'   # '은행나무 암나무' 포함
    if '벚' in s: return '벚나무류'
    if '버즘' in s: return '양버즘나무'
    if '잣나무' in s: return '잣나무'
    return s
d['n']=d.WDPT_NM.map(n)
t=pd.read_csv(REPO+'trees.csv',encoding='utf-8-sig'); s=pd.read_csv(REPO+'sites.csv',encoding='utf-8-sig').set_index('site_id')
t['n']=t.수종.map(n)
xy=lambda lon,lat:np.c_[(lon-127)*111320*np.cos(np.radians(37.55)),(lat-37.55)*110574]
P=xy(t.lon.values,t.lat.values); Q=xy(d.lon.values,d.lat.values)
for c in ['수관너비_m','수고_m','흉고지름_cm']: t[c]=np.nan
t['매칭거리_m']=np.nan; t['값출처']=''; t['2012_tree_id']=''
MAXD=10.0
for sp,g in t.groupby('n'):
    cand=d[d.n==sp]
    if cand.empty: continue
    K=cKDTree(xy(cand.lon.values,cand.lat.values)); 
    gi=g.index.values
    # 후보: 각 2026 나무 MAXD 안의 2012 나무
    pairs=K.query_ball_point(xy(g.lon.values,g.lat.values),MAXD)
    cols=sorted({j for p in pairs for j in p})
    if not cols: continue
    cm={j:k for k,j in enumerate(cols)}
    C=np.full((len(gi),len(cols)),1e6)
    for i,p in enumerate(pairs):
        for j in p:
            C[i,cm[j]]=np.hypot(*(xy(g.lon.values[i:i+1],g.lat.values[i:i+1])[0]-xy(cand.lon.values[j:j+1],cand.lat.values[j:j+1])[0]))
    r,c=linear_sum_assignment(C)
    for i,j in zip(r,c):
        if C[i,j]>=1e5: continue
        row=cand.iloc[cols[j]]; ti=gi[i]
        t.loc[ti,['수고_m','흉고지름_cm','수관너비_m']]=[row.THT_HG,row.BHT_DM,row.WTRTB_BT]
        t.loc[ti,'매칭거리_m']=round(C[i,j],1); t.loc[ti,'2012_tree_id']=row.TRE_IDN
        t.loc[ti,'값출처']='2012매칭' if C[i,j]<=5 else '2012매칭(5~10m, 확인필요)'

# (b) 값 없는 나무: 같은 수종의 가장 가까운 2012 나무 값을 빌려 옴 (임시, 팀 회의에서 방식 재논의)
t['차용거리_m']=np.nan
for sp,g in t[t.값출처==''].groupby('n'):
    cand=d[(d.n==sp)&d.THT_HG.notna()&d.WTRTB_BT.notna()&d.BHT_DM.notna()]
    if cand.empty: continue
    K=cKDTree(xy(cand.lon.values,cand.lat.values)); dist,ix=K.query(xy(g.lon.values,g.lat.values))
    for ti,dd,j in zip(g.index,dist,ix):
        row=cand.iloc[j]
        t.loc[ti,['수고_m','흉고지름_cm','수관너비_m']]=[row.THT_HG,row.BHT_DM,row.WTRTB_BT]
        t.loc[ti,'차용거리_m']=round(dd,0); t.loc[ti,'2012_tree_id']=row.TRE_IDN; t.loc[ti,'값출처']='2012차용(최근접 동종)'
# 그래스호퍼용 열
t['x_m']=0.0;t['y_m']=0.0
for sid,g in t.groupby('site_id'):
    o=xy(np.array([s.loc[sid,'lon']]),np.array([s.loc[sid,'lat']]))[0]
    pp=xy(g.lon.values,g.lat.values); t.loc[g.index,'x_m']=(pp[:,0]-o[0]).round(2); t.loc[g.index,'y_m']=(pp[:,1]-o[1]).round(2)
H=t.수고_m*1000
nn=((H-3000)/700).round()
t['판_구간수']=np.where(H.notna()&(nn>=1),nn,np.nan)
t['판_간격_mm']=((H-3000)/t['판_구간수']).round(0)
t['판_개수']=t['판_구간수']+1
t['수종']=t.n; t=t.drop(columns=['n'])   # 그래스호퍼 수종 이름을 2012 매칭에 쓴 이름으로 통일
t.to_csv(REPO+'trees_2012매칭.csv',index=False,encoding='utf-8-sig')
miss=t[t.값출처.str.contains('차용|^$')][['site_id','tree_id','수종','lon','lat','x_m','y_m','차용거리_m','2012_tree_id']]
miss.to_csv(REPO+'trees_차용값_목록.csv',index=False,encoding='utf-8-sig')
rep=t.groupby('site_id').agg(나무=('tree_id','size'),매칭5m=('값출처',lambda x:(x=='2012매칭').sum()),매칭5_10m=('값출처',lambda x:x.str.contains('5~10m').sum()),차용=('값출처',lambda x:x.str.contains('차용').sum()),여전히없음=('값출처',lambda x:(x=='').sum()),
   수고빈칸=('수고_m',lambda x:x.isna().sum()),수관빈칸=('수관너비_m',lambda x:x.isna().sum()))
print(rep.to_string()); print(rep.sum().to_string())
print(t.groupby('site_id')[['수고_m','수관너비_m']].describe().round(1).iloc[:,[1,2,3,5,7,9,10,11,13,15]].to_string())
print('판 개수 분포',t.판_개수.describe().round(1).to_dict(), ' 수고<3.35m(판 계산 불가):',((t.수고_m.notna())&t.판_구간수.isna()).sum())

# 가로수 간격: 같은 후보지에서 인공 가로수가 만들어지는 나무(판 구간수 있음)끼리, 가장 가까운 다른 나무까지 거리(m)
# 관목(수고 없음)·수고 3m 이하 나무는 간격 계산에서 뺌 (12/12 결정 (a))
t=pd.read_csv(REPO+'trees_2012매칭.csv',encoding='utf-8-sig')
t['간격_m']=np.nan
for sid,g in t.groupby('site_id'):
    gv=g[g['판_구간수'].notna()]
    if len(gv)<2: continue
    P=gv[['x_m','y_m']].values; K=cKDTree(P); dd,_=K.query(P,k=2)
    t.loc[gv.index,'간격_m']=dd[:,1].round(2)
t.to_csv(REPO+'trees_2012매칭.csv',index=False,encoding='utf-8-sig')
print(t.groupby('site_id').간격_m.describe(percentiles=[.1,.5,.9]).round(1)[['min','10%','50%','90%','max']].to_string())
