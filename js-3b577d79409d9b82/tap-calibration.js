import { AUDIO_LATENCY, audibleContextTime } from './engine.js';

const PERIOD = .5, WARMUP = 2, TOTAL = 16, REQUIRED = 8;
function median(values) {
  const list = [...values].sort((a,b)=>a-b);
  const mid = Math.floor(list.length/2);
  return list.length%2 ? list[mid] : (list[mid-1]+list[mid])/2;
}

// Schedule clicks on Web Audio itself and put taps on the same AudioContext clock as gameplay.
export function setupCalibration(container, save) {
  const start=container.querySelector('.cal-start'), pad=container.querySelector('.cal-pad');
  const status=container.querySelector('[role="status"]');
  let context, first, deadline, version=0, engaged=false;
  let residuals = new Map();
  function stop() {
    version++; engaged=false; clearTimeout(deadline);
    if(context)context.close().catch(()=>{});
    context=null; start.disabled=false; pad.hidden=true;
    document.removeEventListener('visibilitychange',visibility);
  }
  function visibility() {
    if (document.hidden){stop();status.textContent='校准已暂停，可重新开始。';}
  }
  function sample(stamp) {
    if (!engaged || !context || context.state!=='running') return;
    const now=audibleContextTime(context,stamp);
    const index=Math.round((now-first)/PERIOD);
    if(index<WARMUP || index>=TOTAL || residuals.has(index))return;
    const delta=1000*(now-first-index*PERIOD);
    if(Math.abs(delta)>210) return;
    residuals.set(index,delta);
    status.textContent='已采到 '+residuals.size+' / '+REQUIRED+' 拍';
    if(residuals.size<REQUIRED)return;
    const taps=[...residuals.values()], center=median(taps);
    const spread=median(taps.map(n=>Math.abs(n-center)));
    stop();
    if (spread>38) {
      status.textContent='本轮落点较分散，请跟稳拍后再测一次。';
      return;
    }
    const correction=Math.max(-150,Math.min(150,-Math.round(center/5)*5));
    save(correction);
    status.textContent='已应用 '+(correction>0?'+':'')+correction+' ms'+(Math.abs(center)>150?'（校准范围上限）':'')+'。';
  }
  pad.onpointerdown=e=>{
    if(e.pointerType==='mouse' && e.button!==0)return;
    e.preventDefault(); sample(e.timeStamp);
  };
  pad.onkeydown=e=>{
    if(e.code==='Space'||e.code==='Enter'){e.preventDefault();if(!e.repeat)sample(e.timeStamp);}
  };
  pad.onclick=e=>{if(e.detail===0)sample(e.timeStamp);};
  start.onclick=async()=>{
    stop();
    const Audio=window.AudioContext || window.webkitAudioContext;
    if(!Audio){status.textContent='此浏览器可用上方滑杆手动校准。';return;}
    const ticket=version;
    start.disabled=true;
    try {
      context=new Audio({latencyHint:AUDIO_LATENCY}); await context.resume();
      if(ticket!==version)return;
      const ctx=context;
      first=ctx.currentTime+.32; residuals=new Map(); engaged=true;
      for(let i=0;i<TOTAL;i++){
        const t=first+i*PERIOD, osc=ctx.createOscillator(), amp=ctx.createGain();
        osc.frequency.value=i<WARMUP?730:980;
        amp.gain.setValueAtTime(.0001,t);amp.gain.exponentialRampToValueAtTime(.22,t+.002);
        amp.gain.exponentialRampToValueAtTime(.0001,t+.046);
        osc.connect(amp).connect(ctx.destination);osc.start(t);osc.stop(t+.052);
      }
      pad.hidden=false;pad.focus({preventScroll:true});
      status.textContent='先听两拍，再跟着提示音敲 8 拍。';
      document.addEventListener('visibilitychange',visibility);
      deadline=setTimeout(()=>{stop();status.textContent='本轮采样不足，请重新开始。';},(TOTAL*PERIOD+.65)*1000);
    } catch {
      if(ticket===version){stop();status.textContent='提示音未能播放，可重新开始或手动校准。';}
    }
  };
  return stop;
}
