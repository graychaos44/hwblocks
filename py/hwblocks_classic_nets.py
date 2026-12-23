"""Small independent ports; reference/classic is imported by parity checks only."""
import torch
from torch import nn
from torch.nn import functional as T
class Residual(nn.Module):
    def __init__(self,w):
        super().__init__();self.conv1=nn.Conv2d(w,w,3,padding=1,bias=False);self.conv2=nn.Conv2d(w,w,3,padding=1,bias=False)
    def forward(self,x):return T.relu(self.conv2(T.relu(self.conv1(x)))+x)
class DeepThinking(nn.Module):
    def __init__(self,inputs=3,width=16,outputs=2):
        super().__init__();self.projection=nn.Sequential(nn.Conv2d(inputs,width,3,padding=1,bias=False),nn.ReLU())
        self.recur_block=nn.Sequential(nn.Conv2d(width+inputs,width,3,padding=1,bias=False),nn.Sequential(Residual(width),Residual(width)))
        self.head=nn.Sequential(nn.Conv2d(width,32,3,padding=1,bias=False),nn.ReLU(),nn.Conv2d(32,8,3,padding=1,bias=False),nn.ReLU(),nn.Conv2d(8,outputs,3,padding=1,bias=False))
    def forward(self,x,iterations=8,all_outputs=False):
        h=self.projection(x);out=[]
        for _ in range(iterations):
            h=self.recur_block(torch.cat([h,x],1))
            if all_outputs:out.append(self.head(h))
        return torch.stack(out,1) if all_outputs else self.head(h)
class VIN(nn.Module):
    def __init__(self,inputs=2,hidden=150,q=10,outputs=8):
        super().__init__();self.h=nn.Conv2d(inputs,hidden,3,padding=1);self.r=nn.Conv2d(hidden,1,1,bias=False);self.q=nn.Conv2d(1,q,3,padding=1,bias=False)
        self.w=nn.Parameter(torch.zeros(q,1,3,3));self.fc=nn.Linear(q,outputs,bias=False)
    def forward(self,x,s,iterations=8):
        r=self.r(self.h(x));q=self.q(r);v=q.max(1,keepdim=True).values
        w=torch.cat([self.q.weight,self.w],1)
        for _ in range(iterations-1):q=T.conv2d(torch.cat([r,v],1),w,padding=1);v=q.max(1,keepdim=True).values
        q=T.conv2d(torch.cat([r,v],1),w,padding=1)
        return self.fc(q.flatten(2)[torch.arange(len(x)),:,s])
class MazeNet(nn.Module):
    def __init__(self,kind):
        super().__init__();self.kind=kind;self.net=VIN(outputs=6) if kind=='vin' else DeepThinking(outputs=6)
    def forward(self,x,iterations=8):
        s=x[:,1].flatten(1).argmax(1)
        if self.kind=='vin':return self.net(x[:,[0,2]],s,iterations)
        return self.net(x,iterations).flatten(2)[torch.arange(len(x)),:,s]
class SichuanNet(nn.Module):
    def __init__(self):
        super().__init__();self.net=DeepThinking(inputs=6,outputs=8)
        self.pair=nn.Linear(16,1);self.none=nn.Linear(8,1)
        self.register_buffer('a',torch.tensor([r*7+c for r in range(1,5) for c in range(1,6)]))
        import itertools
        self.register_buffer('pairs',torch.tensor(list(itertools.combinations(range(20),2))))
    def forward(self,x,iterations=8):
        h=self.net(x,iterations);f=h.flatten(2)[:,:,self.a].transpose(1,2)
        pair=self.pair(torch.cat([f[:,self.pairs[:,0]],f[:,self.pairs[:,1]]],-1)).squeeze(-1)
        return torch.cat([self.none(h.mean((2,3))),pair],1)
