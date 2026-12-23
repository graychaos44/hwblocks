'use strict';
// 기대값은 망이나 블록 컴파일러를 부르지 않는 일반 규칙으로 계산한다.
function win(board,p){for(let r=0;r<6;r++)for(let c=0;c<7;c++)for(const [dr,dc]of [[0,1],[1,0],[1,1],[-1,1]]){let ok=true;for(let i=0;i<4;i++){const rr=r+dr*i,cc=c+dc*i;if(rr<0||rr>5||cc<0||cc>6||board[rr*7+cc]!==p)ok=false;}if(ok)return true;}return false;}
function winning(b,p){for(let c=0;c<7;c++){if(b[c]!==0)continue;let r=5;while(r>=0&&b[r*7+c]!==0)r--;if(r<0)continue;const t=b.slice();t[r*7+c]=p;if(win(t,p))return c;}return -1;}
function rule(id,x,state={}){let y;
 switch(id){
 case 'in_range':y=+(x[1]<=x[0]&&x[0]<=x[2]);break;
 case 'count_equal':y=x.slice(0,4).filter(v=>v===x[4]).length;break;
 case 'first_true':y=x.findIndex(Boolean);break;
 case 'argmax':y=x.indexOf(Math.max(...x));break;
 case 'toggle':state.v=x[0]?1-(state.v||0):(state.v||0);y=state.v;break;
 case 'counter':state.v=Math.min(x[1],(state.v||0)+x[0]);y=state.v;break;
 case 'cooldown':state.v=x[0]?x[1]:Math.max(0,(state.v||0)-1);y=+(state.v>0);break;
 case 'rising':y=+(x[0]===1&&(state.v||0)===0);state.v=x[0];break;
 case 'bottom_empty':y=-1;for(let i=5;i>=0;i--)if(x[i]===0){y=i;break;}break;
 case 'window_three':y=+(x.filter(v=>v===1).length===3&&x.filter(v=>v===0).length===1);break;
 case 'connect4_move':y=winning(x,-1);if(y<0)y=winning(x,1);break;
 case 'distance':y=x[0]<=0.25?0:x[0]<=0.5?1:2;break;
 case 'direction_index':y=x.indexOf(1);break;
 case 'index_direction':y=Array.from({length:4},(_,i)=>+(i===x[0]));break;
 case 'abs':y=Math.abs(x[0]);break;
 case 'sign':y=Math.sign(x[0]);break;
 case 'bucket':y=Math.floor(x[0]/4);break;
 case 'near':y=+(Math.abs(x[0]-x[1])<=x[2]);break;
 case 'mean4':y=(x[0]+x[1]+x[2]+x[3])/4;break;
 case 'step_toward':y=x[0]+Math.max(-x[2],Math.min(x[2],x[1]-x[0]));break;
 case 'falling':y=+(x[0]===0&&(state.v||0)===1);state.v=x[0];break;
 case 'changed':y=+(x[0]!==(state.v||0));state.v=x[0];break;
 case 'latch':state.v=x[0]?1:x[1]?0:(state.v||0);y=state.v;break;
 case 'hold_timer':state.v=x[0]?Math.min(16,(state.v||0)+1):0;y=+(x[0]===1&&state.v>=x[1]);break;
 case 'peak':state.v=x[1]?0:Math.max(state.v||0,x[0]);y=state.v;break;
 case 'delay2':state.q=state.q||[0,0];y=state.q[0];state.q=[state.q[1],x[0]];break;
 case 'recent_count':state.q=state.q||[0,0];y=x[0]+state.q[0]+state.q[1];state.q=[state.q[1],x[0]];break;
 case 'argmin':y=x.indexOf(Math.min(...x));break;
 case 'count_at_least':y=x.slice(0,4).filter(v=>v>=x[4]).length;break;
 case 'neighbors8':y=x.filter(v=>v===1).length;break;
 case 'row_full':y=+x.every(v=>v===1);break;
 case 'holes':{let seen=false;y=0;for(const v of x){if(v)seen=true;else if(seen)y++;}}break;
 case 'column_height':{const i=x.indexOf(1);y=i<0?0:6-i;}break;
 case 'overlap':y=+(x[0]<=x[3]&&x[2]<=x[1]&&x[4]<=x[7]&&x[6]<=x[5]);break;
 case 'toward':case 'away':{const s=id==='away'?-1:1,dx=s*x[0],dy=s*x[1];y=dx===0&&dy===0?-1:Math.abs(dx)>=Math.abs(dy)?(dx>0?1:3):(dy>0?2:0);}break;
 case 'manhattan':y=Math.abs(x[0])+Math.abs(x[1]);break;
 case 'chebyshev':y=Math.max(Math.abs(x[0]),Math.abs(x[1]));break;
 case 'predict2':y=x[0]+2*x[1];break;
 case 'bounce':y=x[0]<0?-x[0]:x[0]>8?16-x[0]:x[0];break;
 case 'argmax_wide':y=x.indexOf(Math.max(...x));break;
 case 'fallback':y=x[0]<0?x[1]:x[0];break;
 case 'steer':y=Math.abs(x[0]-x[1])<=x[2]?0:x[0]>x[1]?1:2;break;
 case 'absdiff':y=Math.abs(x[0]-x[1]);break;
 default:{let v=require('./msx_rules.js').rule(id,x,state);if(v===null)v=require('./scratch_rules.js').rule(id,x,state);if(v===null)v=require('./explore_rules.js').rule(id,x,state);if(v===null)v=require('./signal_rules.js').rule(id,x,state);if(v===null)v=require('./algo_rules.js').rule(id,x);if(v===null)throw Error(id);y=v;}
 }return Array.isArray(y)?y:[y];
}
module.exports={rule,winning};
