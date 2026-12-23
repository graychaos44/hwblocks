// 검사 도구 공통 환경 (node). 규칙은 tools/hw_env.sh 와 같다.
// python(): HW_PYTHON > ~/.config/hwblocks/python 에 적은 경로(있으면) > python3.   pin(): [명령, ...인자] 배열, 안 붙이면 [].
// HW_PIN_CMD 는 빈값 또는 none 이면 안 붙임. 설정이 없으면 리눅스+taskset -c 8-23 이 되는 때만 붙임.
const fs=require('fs');const os=require('os');const {spawnSync}=require('child_process');
const LOCAL_PYTHON_FILE=require('path').join(os.homedir(),'.config/hwblocks/python');
function python(){
  if(process.env.HW_PYTHON)return process.env.HW_PYTHON;
  try{const p=fs.readFileSync(LOCAL_PYTHON_FILE,'utf8').trim();if(p){fs.accessSync(p,fs.constants.X_OK);return p;}}catch(e){}
  return 'python3';
}
function pin(){
  if(process.env.HW_PIN_CMD!==undefined){
    const v=process.env.HW_PIN_CMD.trim();
    return v===''||v==='none'?[]:v.split(/\s+/);
  }
  if(os.platform()==='linux'){
    const r=spawnSync('taskset',['-c','8-23','true'],{stdio:'ignore'});
    if(!r.error&&r.status===0)return ['taskset','-c','8-23'];
  }
  return [];
}
// 파이썬을 못 돌렸을 때(실행 실패 또는 status null) 한 줄로 분명히 말하고 0 아닌 코드로 끝낸다.
function failIfNoPython(r,who){
  if(r.error||r.status===null){
    const why=r.error?r.error.code+' '+r.error.message:'신호로 끝남 '+r.signal;
    console.error('['+who+'] 파이썬을 실행하지 못했습니다: '+python()+' ('+why+'). 파이썬 3 와 torch 가 있는 실행 파일을 HW_PYTHON 으로 알려 주세요. 예: HW_PYTHON=/경로/python bash tools/check_all.sh');
    process.exit(2);
  }
}
// 일부 격리 환경은 Node 자식의 표준출력 파이프를 빈 글로 돌려준다.
// 검사할 명령의 실제 출력 바이트를 임시 파일로 받아 빈 출력이 기준에 등록되지 않게 한다.
function runNode(args, {cwd, env} = {}) {
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwnode-'));
  const file = path.join(dir, 'stdout');
  try {
    const fd = fs.openSync(file, 'w');
    let r;
    try {
      r = spawnSync(process.execPath, args, {cwd, env, encoding: 'utf8', stdio: ['ignore', fd, 'pipe']});
    } finally { fs.closeSync(fd); }
    if (r.error || r.status === null) throw r.error || Error('Node 실행 중단 ' + r.signal);
    r.stdout = fs.readFileSync(file, 'utf8');
    if (!r.stdout) throw Error('명령 출력이 비었습니다 ' + args.join(' ') + ' ' + r.stderr);
    return r;
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}
module.exports={python,pin,failIfNoPython,LOCAL_PYTHON_FILE,runNode};
