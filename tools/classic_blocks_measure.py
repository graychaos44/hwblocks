#!/usr/bin/env python3
import os,sys,time,json
from pathlib import Path
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'py'))
import numpy as np
import hwblocks_frozen as F
import hwblocks_paths as P
records=[]
for scene in ('maze','sichuan'):
 data=F.make_data(scene);ii=data['split']==2;c=json.loads((ROOT/f'library/pathfinding/{scene}.json').read_text())
 for seed in F.SEEDS:
  start=time.perf_counter();out=P.evaluate(c,data['x'][ii]);elapsed=time.perf_counter()-start;accuracy=float((out==data['y'][ii]).all(1).mean());assert accuracy==1
  records.append(dict(scene=scene,seed=seed,accuracy=accuracy,seconds=elapsed,boards=int(sum(ii)),weights=82112 if scene=='maze' else 19126))
(ROOT/'connections/classic/blocks.json').write_text(json.dumps(records,indent=2)+'\n')
print(records)
