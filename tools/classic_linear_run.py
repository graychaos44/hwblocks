#!/usr/bin/env python3
import os,sys
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
sys.path.insert(0,os.path.join(os.path.dirname(__file__),'..','py'))
import hwblocks_classic_connection as C
for scene in ('sichuan','maze'):
 for noise in (.1,.05,0.):
  for seed in (33,22,11):
   for kind in ('lstsq','linear_adam','lbfgs'):C.supervised(scene,seed,noise,kind)
