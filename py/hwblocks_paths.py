"""Exact compiled path circuits and independent Python reference rules."""
import os
os.environ['OMP_NUM_THREADS']='2'
import sys, json, itertools, collections
from pathlib import Path
import numpy as np
import torch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'py'))
import hwblocks_load as L
from hwblocks_libpack import listing, write_listing
DIRS=[(-1,0),(1,0),(0,-1),(0,1)]
INNER=[r*7+c for r in range(1,5) for c in range(1,6)]
PAIRS=list(itertools.combinations(range(20),2))
def dump(p,x): Path(p).write_text(json.dumps(x,ensure_ascii=False,separators=(',',':'))+'\n')
def maze_rule(x):
    wall=np.asarray(x[:64]).reshape(8,8); s=int(np.argmax(x[64:128])); t=int(np.argmax(x[128:])); dist={t:0}; q=collections.deque([t])
    if wall.flat[s] or wall.flat[t]: return [0,0,0,0,0]
    while q:
        a=q.popleft(); r,c=divmod(a,8)
        for dr,dc in DIRS:
            rr,cc=r+dr,c+dc; b=rr*8+cc
            if 0<=rr<8 and 0<=cc<8 and not wall[rr,cc] and b not in dist: dist[b]=dist[a]+1; q.append(b)
    out=[int(s in dist),0,0,0,0]
    if s in dist and s!=t:
        r,c=divmod(s,8)
        for k,(dr,dc) in enumerate(DIRS):
            rr,cc=r+dr,c+dc
            if 0<=rr<8 and 0<=cc<8 and dist.get(rr*8+cc,999)==dist[s]-1: out[k+1]=1; break
    return out

def sichuan_rule(x):
    # Direction-state search, independent of the circuit's enumerated polylines.
    b=np.zeros((6,7),int); b.flat[INNER]=x
    for k,(ai,bi) in enumerate(PAIRS):
        a,z=INNER[ai],INNER[bi]
        if not x[ai] or x[ai]!=x[bi]: continue
        q=collections.deque([(a,-1,0)]); best={}
        while q:
            p,d,n=q.popleft(); r,c=divmod(p,7)
            for nd,(dr,dc) in enumerate(DIRS):
                rr,cc=r+dr,c+dc; v=rr*7+cc; turns=n+int(d!=-1 and d!=nd)
                if not(0<=rr<6 and 0<=cc<7) or turns>2: continue
                if v==z: return [1,k]
                if b[rr,cc] or best.get((v,nd),3)<=turns: continue
                best[v,nd]=turns; q.append((v,nd,turns))
    return [0,-1]

def paths():
    masks=[]; owner=[]
    def segment(a,b):
        r,c=divmod(a,7); rr,cc=divmod(b,7)
        if r==rr:return [r*7+k for k in range(min(c,cc),max(c,cc)+1)]
        assert c==cc
        return [k*7+c for k in range(min(r,rr),max(r,rr)+1)]
    for k,(ai,bi) in enumerate(PAIRS):
        a,b=INNER[ai],INNER[bi]; r,c=divmod(a,7); rr,cc=divmod(b,7); unique=set()
        vertices=[[a,j*7+c,j*7+cc,b] for j in range(6)]+[[a,r*7+j,rr*7+j,b] for j in range(7)]
        for vs in vertices:
            cells=set()
            for u,v in zip(vs,vs[1:]):cells.update(segment(u,v))
            cells.discard(a);cells.discard(b)
            mask=tuple(int(v in cells) for v in INNER)
            if mask not in unique: unique.add(mask);masks.append(mask);owner.append(k)
    return np.array(masks,np.float32),np.array(owner)
MASK,OWNER=paths()

class Circuit:
    def __init__(self,d,hi=1):
        self.parts=[];self.cells=[];self.cache={}
        for i in range(d):
            self.parts.append(dict(id=f'x{i}',op='source'));self.cells.append(dict(id=f'x{i}',name=f'x{i}',policy=1,min=0,max=hi,initial=0,grid=1))
    def add(self,op,**kw):
        key=json.dumps([op,kw],sort_keys=True)
        if key in self.cache:return self.cache[key]
        v='p'+str(len(self.parts));self.parts.append(dict(id=v,op=op,**kw));self.cache[key]=v;return v
    def num(self,x):return self.add('constant',value=x)
    def aff(self,terms,bias=0):return self.add('affine',terms=terms,bias=bias)
    def cmp(self,a,b,rel='>='):
        if rel=='<':a,b,rel=b,a,'>'
        return self.add('compare',a=a,b=b,relation=rel)
    def pick(self,c,a,b):return self.add('select',condition=c,yes=a,no=b)
    def inv(self,x):return self.aff([[x,-1]],1)
    def all(self,vs):return self.cmp(self.aff([[v,1] for v in vs]),self.num(len(vs))) if vs else self.num(1)
    def any(self,vs):return self.cmp(self.aff([[v,1] for v in vs]),self.num(1)) if vs else self.num(0)
    def done(self,outputs,title):return dict(version=1,title=title,parts=self.parts,cells=self.cells,outputs=[dict(name=f'y{i}',value=v) for i,v in enumerate(outputs)])

def maze_circuit():
    g=Circuit(192); free=[g.inv(f'x{i}') for i in range(64)]
    reach=[g.all([f'x{128+i}',free[i]]) for i in range(64)]; history=[reach]
    neighbors=[]
    for i in range(64):
        r,c=divmod(i,8);neighbors.append([((r+dr)*8+c+dc) if 0<=r+dr<8 and 0<=c+dc<8 else -1 for dr,dc in DIRS])
    for _ in range(64):
        reach=[g.all([free[i],g.any([reach[i]]+[reach[j] for j in neighbors[i] if j>=0])]) for i in range(64)];history.append(reach)
    distance=[g.aff([[history[k][i],-1] for k in range(64)],64) for i in range(64)]
    # Exactly one source selector. Select/min gates retain deterministic tie order.
    sd=g.aff([[g.add('reglu',terms=[[distance[i],1]],bias=0,gate=[[f'x{64+i}',1]],gateBias=0),1] for i in range(64)])
    valid=g.any([g.all([f'x{64+i}',reach[i]]) for i in range(64)])
    moving=g.all([valid,g.cmp(sd,g.num(0),'>')]); ds=[]
    for k in range(4):
        ds.append(g.aff([[g.add('reglu',terms=[[distance[neighbors[i][k]],1]] if neighbors[i][k]>=0 else [],bias=0 if neighbors[i][k]>=0 else 64,gate=[[f'x{64+i}',1]],gateBias=0),1] for i in range(64)]))
    best=g.num(65); idx=g.num(-1)
    for k,d in enumerate(ds):
        use=g.cmp(d,best,'<'); idx=g.pick(use,g.num(k),idx);best=g.pick(use,d,best)
    out=[valid]+[g.all([moving,g.cmp(idx,g.num(k),'==')]) for k in range(4)]
    return g.done(out,'미로 8x8 정확 규칙')

def sichuan_circuit():
    g=Circuit(20,5); occ=[g.cmp(f'x{i}',g.num(0),'>') for i in range(20)]; routes=[]
    for mask in MASK:
        routes.append(g.cmp(g.aff([[occ[i],1] for i in np.flatnonzero(mask)]),g.num(0),'=='))
    hits=[]
    for k,(a,b) in enumerate(PAIRS):hits.append(g.all([occ[a],g.cmp(f'x{a}',f'x{b}','=='),g.any([routes[j] for j in np.flatnonzero(OWNER==k)])]))
    idx=g.num(-1)
    for k in reversed(range(190)):idx=g.pick(hits[k],g.num(k),idx)
    return g.done([g.any(hits),idx],'사천성 4x5 정확 규칙')

def evaluate(c,x,batch=256):
    made=L.build(c); outputs=[]
    for rows in np.array_split(np.asarray(x,np.float32),max(1,(len(x)+batch-1)//batch)):
        v=L.H.기준평가(made['회로'],rows.T.copy());outputs.append(np.stack([v[w] for w in made['출력'].values()],-1))
    return np.concatenate(outputs)

def random_rows(scene,n,seed):
    rng=np.random.default_rng(seed)
    if scene=='maze':
        x=np.zeros((n,192),np.float32)
        for row in x:
            row[:64]=rng.random(64)<rng.uniform(.1,.65);s,t=rng.integers(64,size=2);row[64+s]=1;row[128+t]=1
        return x
    return np.array([rng.integers(0,6,20)*(rng.random(20)<rng.uniform(.2,1)) for _ in range(n)],np.float32)

def boundary_rows(scene):
    if scene=='maze':
        out=[]
        for w,s,t in [(0,0,63),(1,0,63),(0,0,0),(1,0,0),(0,27,36),(0,63,0)]:
            row=np.zeros(192,np.float32);row[:64]=w;row[64+s]=1;row[128+t]=1;out.append(row)
        # Long one-cell snake, disconnected corridor and an exact up/down tie.
        row=out[0].copy();wall=np.ones((8,8),np.float32)
        for r in range(0,8,2):
            wall[r,:]=0
            if r<6:wall[r+1,7 if r%4==0 else 0]=0
        row[:64]=wall.flat;row[128:]=0;row[128+48]=1;out.append(row)
        row=row.copy();row[7]=1;out.append(row)
        row=np.zeros(192,np.float32);row[64+27]=1;row[128+29]=1;row[28]=1;out.append(row)
        return out
    out=[np.zeros(20,np.float32),np.ones(20,np.float32),np.arange(20,dtype=np.float32)%5+1]
    for a,b in [(0,1),(0,19),(0,4),(0,15),(6,8),(6,18)]:
        row=np.zeros(20,np.float32);row[a]=row[b]=5;out.append(row)
    # Interior 3-turn-only pair, blocking and border escape examples.
    for seed in range(15):out.append(random_rows('sichuan',1,seed)[0])
    return out

def build_library():
    catalog=listing();entries=[]
    for scene,make,rule in [('maze',maze_circuit,maze_rule),('sichuan',sichuan_circuit,sichuan_rule)]:
        c=make();dump(ROOT/f'library/pathfinding/{scene}.json',c)
        rows=boundary_rows(scene)+list(random_rows(scene,32,850))
        dump(ROOT/f'library/pathfinding/{scene}.test.json',dict(rule='py/hwblocks_paths.py:'+rule.__name__,pairs=[dict(input=x.tolist(),expected=rule(x)) for x in rows]))
        entries.append(dict(id=scene,path=f'pathfinding/{scene}.json',format='circuit-v1',name=c['title'],test=f'pathfinding/{scene}.test.json'))
    catalog['circuitItems']=entries;write_listing(catalog)

if __name__=='__main__': build_library()

# ==================== 크기 파라미터 일반화 (10-28 크기 실험) ====================
# 위 기존 8×8·4×5 함수와 결과 파일 생성은 그대로 두고, 아래로 확장 함수만 더한다.
# 펼친 꼴(순회회로)과 반복 꼴(기억 칸) 둘 다 만든다. 규칙과 배선 순서는 표2·표3 기준과 동일.

MAZE_SIZES=[8,12,16,24,32,48,64]
SIE_SIZES=[(4,5,5),(6,8,10),(8,12,20),(8,17,36)]
EXPANDED_LIMIT=200*1024*1024        # 펼친 꼴 JSON 이 이보다 커질 판은 만들지 않는다

class _CountCircuit(Circuit):
    """부품 개수만 세는 계산기(어림용): add 가 저장·직렬화 없이 번호만 센다(상수 몇 개 공유 차이 1% 미만)."""
    def __init__(self,d,hi=1):
        self.parts=list(range(d));self.cells=[];self.cache={}
    def add(self,op,**kw):
        self.parts.append(0);return 'c'+str(len(self.parts))

def expanded_estimate(n):
    """미로 펼친 꼴 회로의 어림 통계. 부품(전선) 개수는 maze_circuit_n(count_only) 로 정확 세고,
    JSON 바이트 = 부품×82.4B(실측 maze.json 17316개/1.43MB) + 신호 연결 수×16.7B(실측 평균 3.90개/부품).
    연결 수: 자유칸 역전 n^2, 칸별 더하기 n^2, 파동 한 겹에 있음칸 2·n^2 + 더하기(자기+주변) 5·n^2.
    (count_only 는 cache 없이 매 add 마다 새 번호만 센다 — 실제로는 같은 파동 식이 중복되어
     n=8 에 25651 대 실측 17316으로 약 1.5배 과다. 어림 바이트는 실측으로 보정한 값을 쓴다:
     24×24 실측 114.26MB ÷ 어림 203.73MB = 1.78 배로 접어 실측 기준으로 환산.)"""
    hw=n*n
    parts=len(maze_circuit_n(n,count_only=True)['parts'])
    links=hw+hw+(hw+1)*(2*hw+5*hw)+6*hw+30
    js=int(parts*82.4+links*16.7+4096)
    return dict(parts=parts,links=links,json=js,json_어림_보정=int(js/1.78),waves=hw,mem=0)

def maze_rule_n(x,n):
    """미로 규칙 코드(기준)의 n×n 일반판 — maze_rule 과 같은 BFS(도착에서 출발)·같은 첫걸음 골라내기.

    입력은 3n^2: 벽(n^2) + 출발 원핫(n^2) + 도착 원핫(n^2). 답은 [있음, 위, 아래, 왼쪽, 오른쪽] 0/1 다섯.
    다른 점: 보드변경 없음(답만)."""
    wall=np.asarray(x[:n*n]).reshape(n,n); s=int(np.argmax(x[n*n:2*n*n])); t=int(np.argmax(x[2*n*n:]))
    dist={t:0}; q=collections.deque([t])
    if wall.flat[s] or wall.flat[t]: return [0,0,0,0,0]
    while q:
        a=q.popleft(); r,c=divmod(a,n)
        for dr,dc in DIRS:
            rr,cc=r+dr,c+dc; b=rr*n+cc
            if 0<=rr<n and 0<=cc<n and not wall[rr,cc] and b not in dist: dist[b]=dist[a]+1; q.append(b)
    out=[int(s in dist),0,0,0,0]
    if s in dist and s!=t:
        r,c=divmod(s,n)
        for k,(dr,dc) in enumerate(DIRS):
            rr,cc=r+dr,c+dc
            if 0<=rr<n and 0<=cc<n and dist.get(rr*n+cc,999)==dist[s]-1: out[k+1]=1; break
    return out

def sichuan_rule_n(x,h,w):
    """사천성 규칙 코드(기준)의 일반판 — sichuan_rule 과 같은 방향탐색(꺾임 2 이하)·같은 짝 순서.

    입력은 안쪽 h*w 칸의 블록 번호(0=빈칸, 1..kinds). 답은 [있음, 짝번호] 또는 [0,-1].
    바깥 한 겹 빈 테두리((h+2)*(w+2) 격자) 규칙은 v10 과 똑같다. 다른 점: 보드변경 없음(답만)."""
    gw=w+2
    INNER=[r*gw+c for r in range(1,h+1) for c in range(1,w+1)]
    x=np.asarray(x)
    b=np.zeros((h+2,w+2),int); b.flat[INNER]=x
    for k,(ai,bi) in enumerate(itertools.combinations(range(h*w),2)):
        a,z=INNER[ai],INNER[bi]
        if not x[ai] or x[ai]!=x[bi]: continue
        q=collections.deque([(a,-1,0)]); best={}
        while q:
            p,d,n=q.popleft(); r,c=divmod(p,gw)
            for nd,(dr,dc) in enumerate(DIRS):
                rr,cc=r+dr,c+dc; v=rr*gw+cc; turns=n+int(d!=-1 and d!=nd)
                if not(0<=rr<h+2 and 0<=cc<gw) or turns>2: continue
                if v==z: return [1,k]
                if b[rr,cc] or best.get((v,nd),3)<=turns: continue
                best[v,nd]=turns; q.append((v,nd,turns))
    return [0,-1]

_ROUTES_CACHE={}
def routes_n(h,w):
    """사천성 경로 열거 일반판 — paths() 와 같은 규칙·같은 순서 ((h+2)*(w+2) 격자, 안쪽 h*w)."""
    if (h,w) in _ROUTES_CACHE: return _ROUTES_CACHE[(h,w)]
    gw=w+2
    INNER=[r*gw+c for r in range(1,h+1) for c in range(1,w+1)]
    def segment(a,b):
        r,c=divmod(a,gw); rr,cc=divmod(b,gw)
        if r==rr: return [r*gw+kk for kk in range(min(c,cc),max(c,cc)+1)]
        assert c==cc
        return [kk*gw+c for kk in range(min(r,rr),max(r,rr)+1)]
    masks=[]; owner=[]
    for kk,(ai,bi) in enumerate(itertools.combinations(range(h*w),2)):
        a,b=INNER[ai],INNER[bi]; r,c=divmod(a,gw); rr,cc=divmod(b,gw); unique=set()
        vertices=[[a,j*gw+c,j*gw+cc,b] for j in range(h+2)]+[[a,r*gw+j,rr*gw+j,b] for j in range(w+2)]
        for vs in vertices:
            cells=set()
            for u,v in zip(vs,vs[1:]): cells.update(segment(u,v))
            cells.discard(a); cells.discard(b)
            mask=tuple(int(v in cells) for v in INNER)
            if mask not in unique: unique.add(mask); masks.append(mask); owner.append(kk)
    out=(np.array(masks,np.float32),np.array(owner)); _ROUTES_CACHE[(h,w)]=out
    return out

def maze_circuit_n(n,count_only=False):
    """펼친 꼴: n×n 미로 회로 — maze_circuit(표2 규칙 그대로) 의 크기 일반화. 입력 3n^2.
    count_only=True 면 부품·전선을 실제로 저장하지 않고 개수만 센다(어림용, 결과 구조 동일)."""
    hw=n*n
    g=Circuit(3*hw) if not count_only else _CountCircuit(3*hw); free=[g.inv(f'x{i}') for i in range(hw)]
    reach=[g.all([f'x{2*hw+i}',free[i]]) for i in range(hw)]; history=[reach]
    neighbors=[]
    for i in range(hw):
        r,c=divmod(i,n); neighbors.append([((r+dr)*n+c+dc) if 0<=r+dr<n and 0<=c+dc<n else -1 for dr,dc in DIRS])
    for _ in range(hw):
        reach=[g.all([free[i],g.any([reach[i]]+[reach[j] for j in neighbors[i] if j>=0])]) for i in range(hw)]; history.append(reach)
    distance=[g.aff([[history[kk][i],-1] for kk in range(hw)],hw) for i in range(hw)]
    # Exactly one source selector. Select/min gates retain deterministic tie order.
    sd=g.aff([[g.add('reglu',terms=[[distance[i],1]],bias=0,gate=[[f'x{hw+i}',1]],gateBias=0),1] for i in range(hw)])
    valid=g.any([g.all([f'x{hw+i}',reach[i]]) for i in range(hw)])
    moving=g.all([valid,g.cmp(sd,g.num(0),'>')]); ds=[]
    for k in range(4):
        ds.append(g.aff([[g.add('reglu',terms=[[distance[neighbors[i][k]],1]] if neighbors[i][k]>=0 else [],bias=0 if neighbors[i][k]>=0 else hw,gate=[[f'x{hw+i}',1]],gateBias=0),1] for i in range(hw)]))
    best=g.num(hw+1); idx=g.num(-1)
    for k,d in enumerate(ds):
        use=g.cmp(d,best,'<'); idx=g.pick(use,g.num(k),idx); best=g.pick(use,d,best)
    out=[valid]+[g.all([moving,g.cmp(idx,g.num(k),'==')]) for k in range(4)]
    return g.done(out,f'미로 {n}x{n} 정확 규칙')

def sichuan_circuit_n(h,w,kinds):
    """펼친 꼴: (h x w) 사천성 회로 — sichuan_circuit(표3 규칙 그대로) 의 크기 일반화. 칸값 0..kinds.

    (4,5,5) 는 표 3의 회로와 한 바이트도 같아야 하니 칸 값 상한은 max(5, 종류 수)."""
    hw=h*w; MASK,OWNER=routes_n(h,w)
    pairs=list(itertools.combinations(range(hw),2))
    g=Circuit(hw,max(5,kinds)); occ=[g.cmp(f'x{i}',g.num(0),'>') for i in range(hw)]; routes=[]
    for mask in MASK:
        routes.append(g.cmp(g.aff([[occ[i],1] for i in np.flatnonzero(mask)]),g.num(0),'=='))
    hits=[]
    for k,(a,b) in enumerate(pairs):hits.append(g.all([occ[a],g.cmp(f'x{a}',f'x{b}','=='),g.any([routes[j] for j in np.flatnonzero(OWNER==k)])]))
    idx=g.num(-1)
    for k in reversed(range(len(pairs))):idx=g.pick(hits[k],g.num(k),idx)
    return g.done([g.any(hits),idx],f'사천성 {h}x{w} 정확 규칙')

def maze_iter_circuit(n):
    """반복 꼴: 거리 넓히기 한 겹을 기억 칸으로. 같은 회로를 안 바뀔 때까지 돌려 쓴다.

    기억 칸 2n^2 개(기존 부품 종류만 — 정책 3 정수 입력칸 형태, 쿨다운 타이머처럼 'next' 로 다음값):
    - d_i: 도착에서 남은 거리. 벽·미도달은 BIG=n^2+1. 초기 BIG. 0..BIG.
    - f_i: 빈칸 표시 0/1(벽 입력을 첫 틱에 복사해 계속 갱신).
    새 값(모두 정수·f32 정확): d_i' = 벽이면 BIG, 도착 칸이면 0, 아니면 min(d_i, (빈칸 주변 d_j+1) 중 첫 최소 상하좌우) —
    최소는 비교+선택 사슬(펼친 꼴의 최소 고르는 순서와 동일). 답/끝 신호는 마지막 칸 d_출발 에서:
    있음 = d_출발 < BIG (벽·미연결 자동 0, v10 규칙과 동일), 방향 k = k번째로 작은 주변 거리(d_출발-1 과 같을 때만 1,
    없으면 전부 0: d_출발=0 은 출발=도착이라 없음만 1 — v10 규칙과 동일), 끝 = 이 틱에 바뀐 칸 없음.
    """
    hw=n*n; BIG=hw+1
    cells=[]; parts=[]; cache={}
    byid={}
    def part(op,**kw):
        key=json.dumps([op,kw],sort_keys=True)
        if key in cache: return cache[key]
        v='p'+str(len(parts)); parts.append(dict(id=v,op=op,**kw)); cache[key]=v; return v
    def num(v): return part('constant',value=float(v))
    def aff(terms,bias=0): return part('affine',terms=terms,bias=float(bias))
    def cmp(a,b,rel='>='):
        if rel=='<': a,b,rel=b,a,'>'
        if rel=='<=': a,b,rel=b,a,'>='
        return part('compare',a=a,b=b,relation=rel)
    def pick(c,yes,no): return part('select',condition=c,yes=yes,no=no)
    Z=0; O=1
    Znum=num(Z); Onum=num(O); BIGN=num(BIG)
    for i in range(3*hw):
        parts.append(dict(id=f'x{i}',op='source')); cells.append(dict(id=f'x{i}',name=f'x{i}',policy=1,min=0,max=1,initial=0,grid=1))
    for i in range(hw):
        parts.append(dict(id=f'd{i}',op='source')); cells.append(dict(id=f'd{i}',name=f'd{i}',policy=3,min=0,max=BIG,initial=BIG,grid=1))
        byid[f'd{i}']=cells[-1]
    for i in range(hw):
        parts.append(dict(id=f'f{i}',op='source')); cells.append(dict(id=f'f{i}',name=f'f{i}',policy=3,min=0,max=1,initial=0,grid=1))
        byid[f'f{i}']=cells[-1]
    neighbors=[]
    for i in range(hw):
        r,c=divmod(i,n)
        neighbors.append([((r+dr)*n+c+dc) if 0<=r+dr<n and 0<=c+dc<n else -1 for dr,dc in DIRS])
    up=[]; down=[]
    for i in range(hw):
        iswall=cmp(f'x{i}',Znum,'>')
        newf=pick(iswall,Znum,Onum)                         # f=1 은 빈칸 (벽 입력을 반대로 복사)
        best=BIGN
        for j in neighbors[i]:
            if j<0: continue
            cand=aff([[f'd{j}',1]],1.0)                       # d_j+1
            ok=cmp(f'f{j}',Znum,'>')                         # 빈칸 주변만
            cand=pick(ok,cand,BIGN)
            use=cmp(cand,best,'<'); best=pick(use,cand,best)
        isgoal=cmp(f'x{2*hw+i}',Znum,'>')
        newd=pick(isgoal,Znum,best)                          # 도착은 항상 0
        newd=pick(cmp(newd,f'd{i}','<'),newd,f'd{i}')        # 더 작아질 때만(한 틱에 한 겹, 값은 내려간다)
        newd=pick(iswall,BIGN,newd)                          # 벽은 항상 BIG
        byid[f'd{i}']['next']=newd; byid[f'f{i}']['next']=newf
        dif=aff([[newd,1],[f'd{i}',-1]]); neg=aff([[newd,-1],[f'd{i}',1]])
        up.append(cmp(dif,Znum,'>')); down.append(cmp(neg,Znum,'>'))
    changed=aff([[u,1] for u in up]+[[v,1] for v in down],0.0)
    done=cmp(changed,Znum,'<=')                              # 하나도 안 바뀜 = 끝 (정수값이므로 정확)
    # 답: 출발 칸의 거리 d_s (출발 원핫 선택, 순서 고정) 와 주변 최소 방향
    sd=aff([[num(0),0]],0.0)
    for i in range(hw): sd=pick(cmp(f'x{hw+i}',Znum,'>'),f'd{i}',sd) if i else f'd{i}' if True else sd
    ds=[]
    for k in range(4):
        val=BIGN
        for i in range(hw):
            j=neighbors[i][k]
            step=aff([[f'd{j}',1]],0.0) if j>=0 else BIGN
            val=pick(cmp(f'x{hw+i}',Znum,'>'),step,val) if i else (step if cmp and True else step)
        ds.append(val)
    valid=pick(cmp(sd,BIGN,'<'),Onum,Znum)
    parts_dir=[]
    for k in range(4):
        okk=cmp(ds[k],sd,'<')                                # d_k < d_s (정수라 = 거리가 1 작음 또는 그 이하)
        parts_dir.append(okk)
    # 펼친 꼴처럼: 최솟값을 고르는 순서(상하좌우) 유지하며 최소가 d_s-1 인 첫 방향만 켠다.
    best=ds[0]; idx=num(0)
    for k in range(1,4):
        use=cmp(ds[k],best,'<'); best=pick(use,ds[k],best); idx=pick(use,num(k),idx)
    tie=all_min=None
    outs=[]
    for k in range(4):
        eq=cmp(cmp(aff([[ds[k],1],[sd,-1]],0.0),num(-0.5),'>'),cmp(aff([[sd,1],[ds[k],-1]],0.0),num(-0.5),'>'),'==') if False else None
        dminus=aff([[sd,1],[ds[k],-1]],0.0)                 # d_s - d_k
        is1=cmp(dminus,Onum,'>='); is1=pick(cmp(dminus,num(2.0),'<'),is1,Znum)  # d_s-d_k == 1
        hit=pick(cmp(idx,num(k),'=='),is1,Znum)
        outs.append(pick(hit,valid,Znum))                   # 있음 이고 최소 전진일 때만 1
    made=dict(version=1,title=f'미로 {n}x{n} 반복 기억 칸',parts=parts,cells=cells,
              outputs=[dict(name='y0',value=valid)]+[dict(name=f'y{k+1}',value=v) for k,v in enumerate(outs)]+[dict(name='done',value=done)])
    return made

def size_boards_maze(n,count,seed):
    """v10 large_data 와 같은 표집(벽 밀도 U(0.1,0.65), 출발·도착 빈칸 처리, 중복 제외, 있음/없음 반반)."""
    rng=np.random.default_rng(10028+seed); xs=[]; ys=[]; counts=[0,0]; seen=set(); half=count//2
    while min(counts)<half:
        g=np.random.default_rng(int(rng.integers(2**31))); row=np.zeros(3*n*n,np.float32)
        row[:n*n]=g.random(n*n)<g.uniform(.1,.65); s,t=g.integers(n*n,size=2); row[n*n+s]=1; row[2*n*n+t]=1; row[s]=row[t]=0
        key=row.tobytes()
        if key in seen: continue
        y=maze_rule_n(row,n); k=int(y[0])
        if counts[k]>=half: continue
        counts[k]+=1; seen.add(key); xs.append(row); ys.append(y)
    return np.array(xs,np.float32),np.array(ys,np.float32)

def size_boards_sie(h,w,kinds,count,seed):
    """v10 random_rows 사천성 표집(칸값 0..kinds, 선택 밀도 U(0.2,1)) + 있음/없음 반반.

    없음 쪽이 안 차면 종류 중복 없이(짝 구조상 없음) 판을 채운다. 최종 판정은 규칙 코드로 한다."""
    hw=h*w; rng=np.random.default_rng(10028+seed); xs=[]; ys=[]; counts=[0,0]; seen=set(); half=count//2
    while min(counts)<half:
        g=np.random.default_rng(int(rng.integers(2**31)))
        if counts[1]<half and hw<=2*kinds:  # 짝이 드문 작은 판: 종류 하나씩 배치
            kinds_here=g.permutation(np.arange(1,kinds+1))[:hw]
            x=np.repeat(kinds_here,2)[:hw].astype(np.float32) if 2*hw<=2*kinds else kinds_here.astype(np.float32)
        else:
            x=(g.integers(0,kinds+1,hw)*(g.random(hw)<g.uniform(.2,1))).astype(np.float32)
        key=x.tobytes()
        if key in seen: continue
        y=sichuan_rule_n(x,h,w); k=int(y[0])
        if counts[k]>=half: continue
        counts[k]+=1; seen.add(key); xs.append(x); ys.append(y)
    return np.array(xs,np.float32),np.array(ys,np.float32)

def iter_eval(c,rows,max_ticks=None):
    """반복 회로 파이썬 평가(기준평가와 같은 f32 연산, 배치): 기억 칸이 안 바뀔 때까지 틱 진행.

    returns (outputs array, ticks array). 마지막(안 바뀐) 틱의 출력이 최종 답이고,
    그때 done(y5)=1. 첫 틱은 칸이 벽 정보를 복사하는 틱이라 2틱째부터 수렴 검사한다.
    수렴한 판은 고정점이라 더 돌아도 그대로다(전체 배치로 함께 진행).
    """
    H=L.H
    made=L.build(c); cells=c['cells']
    inputs=[i for i,cell in enumerate(cells) if cell['policy']==1]
    hw=len(inputs)//3
    if max_ticks is None: max_ticks=2*hw+4     # 지그재기 통로도 2n-2 틱이면 수렴(4n^2보다 작게 두고 미수렴만 기록)
    rows=np.asarray(rows,np.float32); B=len(rows)
    src=np.repeat(made['초기원천'][:,None],B,1)
    for j,i in enumerate(inputs): src[i]=rows[:,j]
    memrows=[i for i,cell in enumerate(cells) if cell['policy']==3]
    nxtw=np.array(made['다음원천'],np.int64)[memrows]     # 기억 행만: 행번호 -> 다음값 전선
    conv=np.zeros(B,bool); used=np.zeros(B,np.int32)
    live=np.ones(B,bool)                        # 아직 안 수렴한 판만 실제로 평가(수렴 판은 고정점이라 빠져도 답 동일)
    for t in range(1,max_ticks+1):           # t = 방금 실행한 틱 번호 (1부터)
        idx=np.flatnonzero(live)
        ev=H.기준평가(made['회로'],src[:,idx].copy(),False)
        nxt=ev[nxtw]                         # (기억칸 수, 활성 배치): 이 틱 결과 다음 칸 값
        still=(nxt==src[np.ix_(memrows,idx)])   # 칸별로 값이 안 바뀜
        newly=still.all(0)                   # 활성 판 전체가 안 바뀜 = 이 틱의 끝 신호(done)=1 (정수값이라 정확)
        fin=idx[newly]; conv[fin]=True; used[fin]=t
        live[fin]=False
        if not live.any(): break
        src[np.ix_(memrows,idx[~newly])]=nxt[:,~newly]
    ev=H.기준평가(made['회로'],src.copy(),False)     # 고정점 그대로 유지되므로 마지막 틱의 답
    out=np.stack([ev[w] for w in made['출력'].values()],-1).astype(np.float32)
    return out,used                          # used=끝 신호가 처음 1이 된 틱(미수렴이면 0)

# ---------- 크기 실험용 파일 저장 래퍼 (10-28) ----------
CIRCUIT_DIR=ROOT/'connections'/'size'/'circuits'
def _size_file(c,subdir,name):
    d=CIRCUIT_DIR/subdir; d.mkdir(parents=True,exist_ok=True); q=d/(name+'.json')
    q.write_text(json.dumps(c,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    return str(q)
def _size_payload(c,path):
    out=dict(c); out['파일']=path; return out
def maze_circuit_n_file(n):
    """maze_circuit_n(n) 과 같은 회로를 connections/size/circuits/maze_expanded/maze_NxN.json 에 저장하고 '파일' 과 함께 돌려준다."""
    c=maze_circuit_n(n); return _size_payload(c,_size_file(c,'maze_expanded',f'maze_{n}x{n}'))
def sichuan_circuit_n_file(h,w,kinds):
    c=sichuan_circuit_n(h,w,kinds); return _size_payload(c,_size_file(c,'sie',f'sie_{h}x{w}x{kinds}'))
def maze_iter_circuit_file(n):
    c=maze_iter_circuit(n); return _size_payload(c,_size_file(c,'maze_iter',f'maze_iter_{n}x{n}'))
def maze_circuit_file():
    c=maze_circuit(); return _size_payload(c,_size_file(c,'check','maze_8x8'))
def sichuan_circuit_file():
    c=sichuan_circuit(); return _size_payload(c,_size_file(c,'check','sie_4x5x5'))
