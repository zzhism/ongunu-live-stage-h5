// All geometry projects from the same audio-time runway into the visible touch deck.
const PAPER = '#f4f4f0';
const ACID = '#e3fb53';
const VOICE = '#dacafa';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const TRAVEL = {easy: 1740, normal: 1460, hard: 1270};
const TAU = Math.PI * 2;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function line(ctx, x1, y1, x2, y2, color, width = 1) {
  ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function polygon(ctx, points, fill, edge, weight = 1) {
  ctx.beginPath(); ctx.moveTo(...points[0]);
  for (const p of points.slice(1)) ctx.lineTo(...p);
  ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  if (edge) {ctx.strokeStyle = edge; ctx.lineWidth = weight; ctx.stroke();}
}

function plate(ctx, x, y, w, h, cut, fill, edge) {
  polygon(ctx, [[x+cut,y],[x+w-cut,y],[x+w,y+cut],[x+w,y+h-cut],
    [x+w-cut,y+h],[x+cut,y+h],[x,y+h-cut],[x,y+cut]], fill, edge);
}

function arc(ctx, x, y, r, from, to, color, width) {
  ctx.beginPath(); ctx.arc(x,y,r,from,to);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

function chevron(ctx, x, y, sign, size, color) {
  ctx.beginPath(); ctx.moveTo(x-sign*size*.4,y-size*.75);
  ctx.lineTo(x+sign*size*.5,y); ctx.lineTo(x-sign*size*.4,y+size*.75);
  ctx.strokeStyle=color; ctx.lineWidth=2; ctx.stroke();
}

export class TrackView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.speed = 1;
    this.reset();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  reset() {
    this.pulses = [];
    this.impactCount = 0;
  }

  resize() {
    const {width,height} = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (width === this.w && height === this.h && ratio === this.ratio) return;
    this.w = width; this.h = height;
    this.ratio = ratio;
    this.canvas.width = Math.round(width*this.ratio); this.canvas.height = Math.round(height*this.ratio);
    this.ctx.setTransform(this.ratio,0,0,this.ratio,0,0);
    this.hitY = height - Math.min(93,height*.19);
    this.backdrop = null;
  }

  // A short window of the playing recording scrolls beneath the controls.
  setWaveform(buffer) {
    if (!buffer) return;
    const pcm = buffer.getChannelData(0);
    const stride = Math.round(buffer.sampleRate / 140);
    this.waveRate = buffer.sampleRate / stride;
    this.wave = new Float32Array(Math.ceil(pcm.length / stride));
    for (let i = 0; i < this.wave.length; i++) {
      let peak = 0;
      for (let j = i*stride; j < Math.min(pcm.length,(i+1)*stride); j+=8) peak = Math.max(peak,Math.abs(pcm[j]));
      this.wave[i] = peak;
    }
  }

  spread(y) {
    // Full-width input pads meet the same rails at the hit line.
    return .64 + .36*clamp(y/Math.max(1,this.hitY),0,1);
  }
  x(fraction, y) { return this.w*(.5+(fraction-.5)*this.spread(y)); }

  pulse(lane,strength=.75) {
    this.pulses[lane] = {at:performance.now(), strength, seed:++this.impactCount};
  }

  makeBackdrop(keys) {
    const c = document.createElement('canvas');
    c.width = this.canvas.width; c.height = this.canvas.height;
    const ctx = c.getContext('2d'); ctx.scale(this.ratio,this.ratio);
    const {w,h,hitY} = this, lanes = keys.length, cell = w/lanes;
    ctx.fillStyle = '#060706'; ctx.fillRect(0,0,w,h);
    const field = ctx.createLinearGradient(0,0,0,hitY);
    field.addColorStop(0,'#292c2b'); field.addColorStop(.13,'#131517');
    field.addColorStop(.64,'#171a1b'); field.addColorStop(1,'#282b2d');
    polygon(ctx,[[this.x(0,0),0],[this.x(1,0),0],[w,hitY],[0,hitY]],field);
    // Flush steel side members frame the projected rails.
    for (const side of [0,1]) {
      const sign=side===0?-1:1, edge=this.x(side,0);
      polygon(ctx,[[edge,0],[edge+sign*14,0],[w*side,hitY],[w*side,hitY-33]],'#383c3e');
      line(ctx,edge+sign*13,0,w*side,hitY-30,'#737875');
    }
    for (let lane=0; lane<lanes; lane++) {
      const l=lane/lanes,r=(lane+1)/lanes;
      if (lane%2===1) polygon(ctx,[[this.x(l,0),0],[this.x(r,0),0],
        [this.x(r,hitY),hitY],[this.x(l,hitY),hitY]],'rgba(0,0,0,.22)');
      for (const side of [.08,.92]) {
        const f=l+side/lanes;
        line(ctx,this.x(f,0),0,this.x(f,hitY),hitY,'#f4f4f008');
      }
    }
    for (let j=0; j<=lanes; j++) {
      const f=j/lanes, outside=j===0||j===lanes;
      line(ctx,this.x(f,0),0,this.x(f,hitY),hitY,outside?'#b6c095':'#898e79',outside?1.4:1);
    }
    // The graduated side plates sit outside the playable field.
    for(let y=10,i=0; y<hitY-12; y+=12,i++){
      const edge=this.x(0,y)-4, len=i%4===0?9:4;
      if(edge>len+2){
        line(ctx,edge-len,y,edge,y,i%4===0?'#9ba483':'#52574d');
        line(ctx,w-edge,y,w-edge+len,y,i%4===0?'#9ba483':'#52574d');
      }
    }
    const ledge=ctx.createLinearGradient(0,hitY+5,0,h);
    ledge.addColorStop(0,'#292d25'); ledge.addColorStop(.24,'#0e100e'); ledge.addColorStop(1,'#0b0c0a');
    ctx.fillStyle=ledge; ctx.fillRect(0,hitY+5,w,h-hitY-5);
    const face=ctx.createLinearGradient(0,hitY-13,0,hitY+42);
    face.addColorStop(0,'#30352b'); face.addColorStop(.33,'#20241d'); face.addColorStop(1,'#11140f');
    const radius=Math.min(29,cell*.235,h*.06), deckY=hitY;
    for(let lane=0;lane<lanes;lane++){
      const cx=(lane+.5)*cell;
      plate(ctx,lane*cell+3,hitY-radius-7,cell-6,2*radius+18,7,face,'#737777');
      line(ctx,lane*cell+12,hitY-radius-5,(lane+1)*cell-12,hitY-radius-5,'#b6bbb6');
      for(const side of [-1,1]) {
        const x=cx+side*(cell/2-12);
        for(let i=0;i<4;i++)line(ctx,x-2,deckY-5+i*4,x+2,deckY-5+i*4,'#6c716a');
      }
      const shell=ctx.createRadialGradient(cx-3,deckY-7,1,cx,deckY,radius+3);
      shell.addColorStop(0,'#3f474b'); shell.addColorStop(.7,'#272d30'); shell.addColorStop(1,'#16191b');
      ctx.beginPath();ctx.arc(cx,deckY,radius,0,TAU);ctx.fillStyle=shell;ctx.fill();
      arc(ctx,cx,deckY,radius+2,0,TAU,'#080908',4);
      arc(ctx,cx,deckY,radius,0,TAU,'#c8cbbc',1.7);
      arc(ctx,cx,deckY,radius-3,0,TAU,'#5d6454',1);
      arc(ctx,cx,deckY,radius-6,Math.PI*1.15,Math.PI*1.85,'#e8eae3',1.5);
      for(let i=0;i<9;i++){
        const a=Math.PI*(.16+i*.085), dx=Math.cos(a),dy=Math.sin(a);
        line(ctx,cx+dx*(radius-4),deckY+dy*(radius-4),cx+dx*(radius-7),deckY+dy*(radius-7),'#838b88');
      }
      if (keys[lane]) {
        ctx.font='bold '+Math.round(radius*.7)+'px "Space Mono",system-ui,sans-serif'; ctx.textAlign='center';
        ctx.textBaseline='middle';ctx.fillStyle=PAPER;ctx.fillText(keys[lane],cx,deckY+1);
      }
    }
    this.backdrop=c; this.atlasKeys=keys.join('');
  }

  waveform(audioMs, fever) {
    if (!this.wave) return;
    const {ctx,w,h}=this, y=h-Math.min(14,h*.034), left=11, right=w-11;
    const needle=left+(right-left)*.28;
    ctx.fillStyle='#090b08';ctx.fillRect(left,y-8,right-left,16);
    ctx.lineWidth=1;
    ctx.beginPath();
    ctx.strokeStyle=fever?ACID:'#a5b76a';
    for(let x=left; x<right; x+=2){
      if (x>needle && x-2<=needle) {
        ctx.stroke(); ctx.beginPath(); ctx.strokeStyle='#59624c';
      }
      const seconds=audioMs/1000+(x-needle)/(right-left)*2.3;
      const amplitude=this.wave[Math.floor(seconds*this.waveRate)] || 0;
      const peak=.7+7*amplitude*amplitude*amplitude;
      ctx.moveTo(x,y-peak); ctx.lineTo(x,y+peak);
    }
    ctx.stroke();
    line(ctx,needle,y-9,needle,y+9,PAPER);
  }

  runway(s,travel) {
    const {ctx,w,hitY}=this;
    const beatMs=60000/s.bpm;
    const next = (1-(s.beatPhase%1+1)%1)*beatMs;
    for(let delta=next;delta<=travel;delta+=beatMs) {
      const y=this.position(delta,travel);
      const beat=Math.round((s.timeMs+delta-this.beatOrigin)/beatMs);
      const bar=beat%4===0;
      line(ctx,this.x(0,y),y,this.x(1,y),y,bar?'#d0dad45a':'#d0d3cb24',bar?1.2:1);
      if (bar) {
        for(let j=0;j<=s.lanes;j++){
          const x=this.x(j/s.lanes,y);
          polygon(ctx,[[x-2,y],[x,y-2],[x+2,y],[x,y+2]],'#a0aba1');
        }
      }
    }
    const energy=s.music || {};
    // Two metered LED strips follow the record's bass and treble.
    for(const side of [0,1]) {
      const level=side ? energy.high : energy.low;
      const sign=side===0?-1:1;
      for(let i=0;i<17;i++) {
        const y=8+i*hitY*.038, end=y+hitY*.018;
        const a=this.x(side,y)+sign*5, b=this.x(side,end)+sign*5;
        const lit=(17-i)/18 < (level || 0);
        line(ctx,a,y,b,end,lit?(s.fever?ACID:'#bccf81'):'#454d48',2.5);
      }
    }
    const heat=REDUCED.matches?0:(s.music?.accent||0);
    const gate=ctx.createLinearGradient(0,hitY-31,0,hitY);
    gate.addColorStop(0,'rgba(225,249,84,0)');gate.addColorStop(1,'rgba(225,249,84,'+(.10+.12*heat)+')');
    ctx.fillStyle=gate;ctx.fillRect(0,hitY-31,w,31);
    const size=w/s.lanes,radius=Math.min(29,size*.235,this.h*.06);
    for(let lane=0;lane<s.lanes;lane++){
      const cx=(lane+.5)*size;
      for(const side of [-1,1]){
        const a=cx+side*(radius+3),b=cx+side*(size*.5-2);
        line(ctx,a,hitY,b,hitY,'#080908',6);
        line(ctx,a,hitY,b,hitY,s.fever?ACID:'#f1f3e4',1.8);
        polygon(ctx,[[a,hitY],[a+side*5,hitY-3],[a+side*5,hitY+3]],ACID);
      }
    }
  }

  position(delta,travel) {
    const t=1-delta/travel;
    return this.hitY*(.79*t+.21*t*Math.max(0,t));
  }

  impact(lane,s,now) {
    const hit=this.pulses[lane], age=hit?now-hit.at:Infinity;
    const glow=clamp(1-age/310,0,1), down=s.pressed[lane];
    if (!down && !glow) return;
    const {ctx,w,hitY}=this, cell=w/s.lanes, x=(lane+.5)*cell;
    const radius=Math.min(29,cell*.235,this.h*.06), y=hitY;
    const power=Math.max(down ? .54 : 0,glow), top=hitY*(1-.71*power);
    const beam=ctx.createLinearGradient(0,top,0,hitY);
    beam.addColorStop(0,'rgba(222,247,90,0)');beam.addColorStop(1,'rgba(222,247,90,'+(.29*power)+')');
    const center=(lane+.5)/s.lanes, halfBeam=Math.min(.22,.38/s.lanes);
    const l=center-halfBeam,r=center+halfBeam;
    polygon(ctx,[[this.x(l,top),top],[this.x(r,top),top],[this.x(r,hitY),hitY],[this.x(l,hitY),hitY]],beam);
    arc(ctx,x,y,radius+1,.07,TAU-.07,ACID,2.5);
    if (glow && !REDUCED.matches){
      const expand=1-glow;
      arc(ctx,x,y,radius+3+14*expand,Math.PI*1.08,Math.PI*1.92,'rgba(233,252,118,'+glow+')',2);
      for(let i=0;i<10;i++) {
        const a=Math.PI*(1.08+i*.085), d=radius+(16+(i%3)*8)*expand*(.8+.3*hit.strength);
        const px=x+Math.cos(a)*d,py=y+Math.sin(a)*d;
        line(ctx,px,py,px+Math.cos(a)*5,py+Math.sin(a)*5,'rgba(244,244,240,'+glow+')');
      }
    }
  }

  note(n,s,travel) {
    const {ctx,hitY,w}=this, held=n.state==='holding';
    const y=held?hitY:this.position(n.timeMs-s.timeMs,travel);
    if(y < -12 || y>hitY+27)return;
    const size=(w/s.lanes)*this.spread(y);
    const width=Math.min(82,size*.72), headH=clamp(8+6*y/hitY,7,16);
    const center=(n.lane+.5)/s.lanes;
    let x=this.x(center,y);
    const slide=n.type==='slide', hold=n.type==='hold', vocal=n.instrument==='vocals';
    const headColor=slide ? ACID : vocal ? VOICE : PAPER;
    if(slide||hold) {
      const endY=Math.min(y,this.position(n.endMs-s.timeMs,travel));
      const target=slide?(n.endLane+.5)/s.lanes:center, endX=this.x(target,endY);
      const progress=held?clamp((s.timeMs-n.timeMs)/(n.endMs-n.timeMs),0,1):0;
      x=this.x(center+(target-center)*progress,y);
      const ribbon=slide?width*.23:width*.48, tail=ribbon*this.spread(endY)/this.spread(y);
      const g=ctx.createLinearGradient(0,endY-1,0,y+1);
      g.addColorStop(0,slide?'#78882c':vocal?'#66547d':'#667060');
      g.addColorStop(1,slide?'#ccd94d':vocal?'#b09bd0':'#c7cfc1');
      polygon(ctx,[[x-ribbon/2,y],[endX-tail/2,endY],[endX+tail/2,endY],[x+ribbon/2,y]],g,headColor);
      line(ctx,x,y,endX,endY,slide?'#f0ff9a':'#ffffff',1);
      for(let f=.22;f<.98;f+=.23) {
        const mx=x+(endX-x)*f,my=y+(endY-y)*f;
        if (slide && Math.abs(endX-x)>16) chevron(ctx,mx,my,Math.sign(endX-x),4,'#1b2511');
        else line(ctx,mx-tail*.32,my,mx+tail*.32,my,'#3f4739');
      }
      plate(ctx,endX-9,endY-3,18,6,2,headColor);
      if(held && !REDUCED.matches){
        for(let i=0;i<5;i++){
          const f=(s.timeMs/280+i/5)%1,dx=Math.sin(i*2.4)*22*f,py=y-34*f;
          line(ctx,x+dx,py,x+dx,py-3,'rgba(247,251,232,'+(1-f)+')');
        }
      }
    }
    const left=x-width/2, top=y-headH/2, cut=Math.min(5,headH*.28);
    plate(ctx,left,top+3,width,headH,cut,'#080908','#45483b');
    plate(ctx,left,top,width,headH,cut,headColor);
    line(ctx,left+cut,top+2,left+width-cut,top+2,slide?'#f9ffc1':'#ffffff');
    if(slide)chevron(ctx,x,y,Math.sign(n.endLane-n.lane),5.2,'#1b200e');
    else if(n.type==='spiral'){
      ctx.font='bold 13px "Space Mono", monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#111';
      ctx.fillText('@',x,y);
    } else {
      // Twin notches and a metal top lip keep tap heads crisp at speed.
      for(const side of [-1,1]) {
        const inset=x+side*width*.36;
        line(ctx,inset-2,y+2,inset+1,y-2,'#697170');
        line(ctx,inset+1,y+2,inset+4,y-2,'#697170');
      }
    }
  }

  draw(s,keys,difficulty='normal') {
    if(!this.w || !this.h || !s.lanes)return;
    const ctx=this.ctx, travel=(TRAVEL[difficulty] || TRAVEL.normal)/this.speed;
    if(!this.backdrop || this.atlasKeys!==keys.join(''))this.makeBackdrop(keys);
    ctx.drawImage(this.backdrop,0,0,this.w,this.h);
    this.runway(s,travel);
    const now=performance.now();
    for(let lane=0;lane<s.lanes;lane++)this.impact(lane,s,now);
    for(const n of s.notes)this.note(n,s,travel);
    this.waveform(s.audioTimeMs,s.fever);
  }
}
