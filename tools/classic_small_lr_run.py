#!/usr/bin/env python3
import os,sys
for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS'):os.environ[k]='2'
sys.path.insert(0,os.path.join(os.path.dirname(__file__),'..','py'))
import hwblocks_classic_connection as C
for scene in ('maze','sichuan'):
 for noise in (0.,.05,.1):
  for seed in (11,22,33):C.supervised(scene,seed,noise,'relu_v10',.0003,20000,512)
