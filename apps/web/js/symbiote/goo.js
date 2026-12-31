// The ink itself. WebGL2, four passes a frame:
//
//   map      once per run: when the flood reaches each point of the screen,
//            and how far that point is from the nearest vein. Everything the
//            body of the ink does is read back out of this.
//   strands  tendrils, claws, barbs and drips, as tapered capsules. Their
//            soft edges add up, so strands that come close grow together.
//   scraps   the torn pieces of page, as cloth.
//   compose  puts it together over the live page: the old page where the ink
//            has not been, clear glass where it has been and settled.
//
// Lengths are CSS pixels, y down, times are seconds.

const QUAD = `#version 300 es
in vec2 aP; out vec2 vUv; void main(){ vUv = aP*.5+.5; gl_Position = vec4(aP,0.,1.); }`;

const NOISE = `
float h11(float n){ return fract(sin(n*127.1)*43758.5453); }
vec2 h22(vec2 p){ vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); a+=dot(a,a.yzx+33.33); return fract((a.xx+a.yz)*a.zy); }
float h21(vec2 p){ vec3 a=fract(vec3(p.xyx)*.1031); a+=dot(a,a.yzx+33.33); return fract((a.x+a.y)*a.z); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*vn(p); p=mat2(1.6,1.2,-1.2,1.6)*p+3.1; a*=.5; } return s/.9375; }`;

const MAP = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform vec2 uSize,uO; uniform float uU,uSeed,uFar;
${NOISE}
void main(){
  vec2 p=vec2(vUv.x,1.-vUv.y)*uSize;
  float n1=fbm(p/(170.*uU)+uSeed), n2=fbm(p/(170.*uU)+uSeed+31.7);
  vec2 d=p-uO; float r=length(d); vec2 dir=d/max(r,1.);
  // Some directions run ahead of others, so the front is a hand, not a disc.
  float lobe=fbm(dir*2.3+uSeed*1.7)*.65+fbm(dir*6.+uSeed)*.35;
  float tau=r/uFar*(1.55-1.1*lobe)+(n1-.5)*.16;
  // Veins: distance to the borders of a warped cell pattern.
  float cell=88.*uU;
  vec2 q=(p+(vec2(n1,n2)-.5)*150.*uU)/cell+uSeed;
  vec2 g=floor(q),f=fract(q),mg,mr; float md=8.;
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ vec2 b=vec2(i,j); vec2 v=b+h22(g+b)-f; float c=dot(v,v); if(c<md){md=c;mr=v;mg=b;} }
  float e=8.;
  for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){ vec2 b=mg+vec2(i,j); vec2 v=b+h22(g+b)-f;
    if(dot(mr-v,mr-v)>1e-5){ float x=dot(.5*(mr+v),normalize(v-mr)); float k=.12; float m=clamp(.5+.5*(e-x)/k,0.,1.); e=mix(e,x,m)-k*m*(1.-m); } }
  e*=cell;
  // Barbs along the veins.
  float rd=1.-abs(2.*vn(p/(15.*uU)+uSeed*3.)-1.);
  e-=pow(rd,5.)*9.*uU;
  // Sinews: long fibres that all run back to where the ink came from.
  float s=vn(dir*24.+vec2(n1,n2)*2.6+uSeed)*.6+vn(dir*61.+vec2(n2,n1)*4.+r/(420.*uU))*.4;
  s=1.-abs(2.*s-1.);
  o=vec4(tau,e/100.,s,n2);
}`;

const STRAND_V = `#version 300 es
in vec2 aP; in vec4 aS; in vec4 aR; uniform vec2 uSize; out vec2 vP; flat out vec4 vS; flat out vec4 vR;
void main(){ vec2 a=aS.xy,b=aS.zw; vec2 d=b-a; float l=length(d); vec2 t=l>.001?d/l:vec2(1,0); vec2 n=vec2(-t.y,t.x);
  float R=max(aR.x,aR.y)*2.+1.5; vec2 p=mix(a-t*R,b+t*R,aP.x*.5+.5)+n*aP.y*R;
  vP=p; vS=aS; vR=aR; gl_Position=vec4(p.x/uSize.x*2.-1.,1.-p.y/uSize.y*2.,0.,1.); }`;
const STRAND_F = `#version 300 es
precision highp float; in vec2 vP; flat in vec4 vS; flat in vec4 vR; out vec4 o; uniform float uMin;
void main(){ vec2 a=vS.xy,b=vS.zw,d=b-a; float h=clamp(dot(vP-a,d)/max(dot(d,d),1e-4),0.,1.);
  float r0=max(mix(vR.x,vR.y,h),.05), r=max(r0,uMin); float x=length(vP-a-d*h)/r;
  // Hairs finer than a texel thin out instead of breaking into beads.
  float k=max(0.,1.-x*x/3.61); float f=k*k*sqrt(r0/r);
  float z=x<1.?sqrt(1.-x*x)*r:0.;
  o=vec4((z+vR.z*smoothstep(1.,.55,x))/48.,0.,vR.w*smoothstep(1.4,.6,x),f); }`;

// Holes left by the scraps, drawn into the strand buffer's second channel.
const HOLE_V = `#version 300 es
in vec2 aP; uniform vec2 uSize; uniform vec4 uRect; out vec2 vP;
void main(){ vec2 p=uRect.xy+(aP*.5+.5)*uRect.zw+aP*14.; vP=p; gl_Position=vec4(p.x/uSize.x*2.-1.,1.-p.y/uSize.y*2.,0.,1.); }`;
const TORN = `
float torn(vec2 p, vec4 r, float seed, float rough){ vec2 c=r.xy+r.zw*.5; vec2 q=abs(p-c)-r.zw*.5;
  float e=max(q.x,q.y); e+=(fbm(p/11.+seed)-.5)*rough+(vn(p/2.6+seed)-.5)*rough*.28+(fbm(p/46.+seed*2.)-.5)*rough*.8; return -e; }`;
const HOLE_F = `#version 300 es
precision highp float; in vec2 vP; out vec4 o; uniform vec4 uRect; uniform float uSeedP,uOpen,uRough;
${NOISE}${TORN}
void main(){ float e=torn(vP,uRect,uSeedP,uRough); o=vec4(0.,smoothstep(-7.,7.,e)*uOpen,0.,0.); }`;

const SCRAP_V = `#version 300 es
in vec2 aP; uniform vec2 uSize; uniform vec4 uRect; uniform vec2 uGrip,uCtl,uO; uniform float uAge,uDur,uLag,uSpin,uSeedP,uU;
out vec2 vSrc; out float vLit; out float vK;
vec2 bez(float e){ return mix(mix(uGrip,uCtl,e),mix(uCtl,uO,e),e); }
void main(){
  vec2 src=uRect.xy+(aP*.5+.5)*uRect.zw+aP*12.; vec2 l=src-uGrip; float diag=length(uRect.zw)+1.;
  float d=length(l)/diag;
  float a=max(0.,uAge-d*uLag); float u=clamp(a/uDur,0.,1.);
  float e=u*u*(.45+.55*u);
  vec2 P=bez(e), T=normalize(bez(min(1.,e+.02))-bez(max(0.,e-.02))+1e-4);
  float k=mix(1.,.07,smoothstep(.3,1.,u));
  float th=uSpin*smoothstep(0.,.95,u); mat2 R=mat2(cos(th),sin(th),-sin(th),cos(th));
  float up=smoothstep(0.,.22,u);
  // Folds roll through the sheet from the grip outward.
  vec2 fd=normalize(vec2(cos(uSeedP*9.),sin(uSeedP*9.))+T*1.2);
  float ph=dot(l,fd)/(24.*uU)-uAge*13.+uSeedP*7.;
  float amp=up*(.35+d)*uU;
  vec2 w=R*(l*k);
  // Pinched at the grip: the sheet is drawn in across the pull.
  vec2 n=vec2(-T.y,T.x); float across=dot(w,n); w-=n*across*up*.38*exp(-d*2.2);
  w+=n*sin(ph)*7.*amp + T*cos(ph*.7)*4.*amp;
  w*=1.+.05*sin(3.14159*min(1.,uAge*6.));
  vec2 p=P+w;
  vSrc=src; vLit=cos(ph)*min(1.,amp*1.7)+dot(l/diag,fd)*up*.5; vK=1.-smoothstep(.9,1.,u);
  gl_Position=vec4(p.x/uSize.x*2.-1.,1.-p.y/uSize.y*2.,0.,1.); }`;
const SCRAP_F = `#version 300 es
precision highp float; in vec2 vSrc; in float vLit; in float vK; out vec4 o;
uniform sampler2D uPage; uniform float uHas,uSeedP,uRough,uDarkPage; uniform vec4 uRect; uniform vec2 uSize; uniform vec3 uFibre;
${NOISE}${TORN}
void main(){ float e=torn(vSrc,uRect,uSeedP,uRough); float a=smoothstep(-1.,1.,e)*vK; if(a<.01) discard;
  vec3 c=uHas>.5?texture(uPage,vSrc/uSize).rgb:uFibre;
  // The torn edge shows the inside of the sheet.
  float fib=fbm(vSrc/3.+uSeedP); float rim=1.-smoothstep(1.5,9.*(.35+fib),e);
  vec3 core=mix(uFibre*(.86+.22*fib),uFibre*(.8+.3*fib),uDarkPage);
  c=mix(c,core,rim*.92);
  float lit=vLit; c*=1.+lit*(lit>0.?.1:.34); c+=max(0.,lit)*.05*(uDarkPage>.5?1.4:.3);
  o=vec4(clamp(c,0.,1.)*a,a); }`;

// What the strands and the scraps shade, small and out of focus.
const SHADE = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uStr,uScr; uniform vec2 uSize; uniform float uU;
void main(){ vec2 a=vec2(0.); for(int i=0;i<18;i++){ float f=float(i)+.5; vec2 d=sqrt(f/18.)*vec2(cos(f*2.39996),sin(f*2.39996))*uU/uSize;
  a+=vec2(smoothstep(.25,.6,texture(uStr,vUv+d*6.).a),texture(uScr,vUv+d*13.).a); } o=vec4(a/18.,0.,1.); }`;

const COMPOSE = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uMap,uStr,uScr,uPage,uShd; uniform vec2 uSize; uniform float uT,uU,uHas,uSpan,uFull,uLight,uScreen,uGone,uDrain;
uniform vec4 uTug[10]; uniform int uTugs; uniform vec3 uBase,uSheenA,uSheenB; uniform vec2 uO,uShake;
const float TH=.52;
float W(float a){ return (a<0.?a*170.:64.*pow(a/.4,1.2))*uU + uFull*420.; }
float age(float tau){ return uT-(.03+uSpan*pow(max(tau,0.),.86)); }
// field in x, height in y
vec2 body(vec4 m){ float a=age(m.x); float t=W(a)-m.y*100.; float f=TH+t/(16.*uU);
  float h=11.*uU*sqrt(clamp(t/(20.*uU),0.,1.)); h+=(m.z*m.z)*8.*uU*smoothstep(0.,14.*uU,t); return vec2(clamp(f,0.,1.3),h); }
// Ink wells up round the edge of a hole, until the flood has been over it.
float lipOf(vec4 m,float hole){ return smoothstep(.02,.4,hole)*(1.-smoothstep(.55,.98,hole))*(1.-smoothstep(.12,.42,age(m.x))); }
vec2 field(vec2 uv){ vec4 m=texture(uMap,uv),s=texture(uStr,uv); vec2 b=body(m);
  float lip=lipOf(m,s.g);
  return vec2(b.x*step(.0,b.x)+s.a+lip*.7, max(b.y,s.r*48.)+lip*6.*uU); }
vec3 shade(vec3 n,float h,float sin_,float onDark){
  vec3 V=vec3(0,0,1),L1=normalize(vec3(-.5,-.75,.62)),L2=normalize(vec3(.8,.35,.45)),L3=normalize(vec3(.1,-1.,.12));
  float core=smoothstep(.12,.45,n.z);
  float s1=core*pow(max(dot(n,normalize(L1+V)),0.),110.), s2=pow(max(dot(n,normalize(L2+V)),0.),46.), s3=pow(max(dot(n,normalize(L3+V)),0.),20.);
  float fr=pow(1.-clamp(n.z,0.,1.),2.6);
  if(uLight>.5){
    // Dough rather than chalk: deep warm folds, light glowing through the thin
    // edges, a tighter wet highlight on top.
    float df=.5+.5*dot(n,L1); vec3 c=mix(uSheenB,uBase,smoothstep(.12,.8,df));
    c=mix(c,uSheenA,smoothstep(.8,.99,df)*.55+fr*.22); c*=1.-.2*sin_*(1.-df);
    c+=uSheenB*fr*(1.-df)*.22;
    return c+s1*.6+s2*vec3(.17,.15,.11)+s3*.06; }
  vec3 c=uBase; c+=uSheenA*(s3*.34+fr*(.16+.5*onDark)); c+=mix(uSheenA,uSheenB,.5+.5*sin(h*.35+n.x*5.))*s2*.6; c+=vec3(1.,.985,.96)*s1*1.15;
  return c; }
float screenDots(vec2 p,float v){ vec2 q=mat2(.7071,-.7071,.7071,.7071)*p/5.2; vec2 c=fract(q)-.5; float r=length(c); return smoothstep(-.08,.08,v*.78-r); }
void main(){
  vec2 uv=vUv, px=vec2(uv.x,1.-uv.y)*uSize; vec4 m=texture(uMap,uv), s=texture(uStr,uv); float hole=s.g;
  vec2 F=field(uv); vec2 E=vec2(1.6)/uSize*max(1.,uU);
  float hx=field(uv+vec2(E.x,0.)).y-field(uv-vec2(E.x,0.)).y, hy=field(uv-vec2(0.,E.y)).y-field(uv+vec2(0.,E.y)).y;
  vec3 n=normalize(vec3(-hx,-hy,3.2*max(1.,uU)));
  float aa=max(fwidth(F.x),.02); float cov=smoothstep(TH-aa,TH+aa,F.x);

  // The old page, pulled about by whatever has hold of it.
  vec2 dsp=uShake; float strain=0.;
  for(int i=0;i<10;i++){ if(i>=uTugs) break; vec2 g=px-uTug[i].xy; float w=exp(-dot(g,g)/(2.*pow(92.*uU,2.))); dsp+=uTug[i].zw*w; }
  dsp+=vec2(hx,hy)*.35*(1.-cov);
  vec2 pp=(px-dsp)/uSize; vec4 old=uHas>.5?vec4(texture(uPage,pp).rgb,1.):vec4(0.);
  float lum=dot(old.rgb,vec3(.3,.6,.1)); float onDark=uHas>.5?1.-smoothstep(.12,.4,lum):0.;
  // Ink throws a soft shadow on the sheet it has not reached yet.
  vec2 so=vec2(-3.,7.)*uU/uSize; float sh=body(texture(uMap,uv+so)).x*.5+body(texture(uMap,uv+so*2.2)).x*.5;
  float shadow=max(smoothstep(.02,.62,sh),min(1.,texture(uShd,uv+so*1.5).r*1.5))*(1.-cov);
  vec4 col=vec4(old.rgb*(1.-shadow*mix(.42,.6,onDark)),old.a);
  if(uHas<.5) col=vec4(0.,0.,0.,shadow*.38);

  float open=uHas>.5?max(cov,smoothstep(.35,.65,hole)):0.; col*=1.-open;

  // The flood: solid while it is fresh, then it dries clear and the new page
  // is what is left. Printed ink dries as a dot screen.
  float a=age(m.x); vec2 b=body(m); float edge=1.-smoothstep(TH,TH+.75,b.x);
  float wet=1.-smoothstep(.1,.46,a); wet=max(wet,edge*(1.-uFull)); if(uHas<.5) wet=1.;
  wet=max(wet,lipOf(m,hole)*1.3);
  // Round the switch it stays a live, solid mass to the end.
  float od=length(px-uO)/uU; wet=max(wet,(1.-smoothstep(70.,150.,od+(m.w-.5)*130.))*(1.-uDrain)); wet=min(wet,1.);
  wet*=1.-uGone;
  float cl=mix(wet,screenDots(px,wet),uScreen*(1.-smoothstep(.93,1.,wet)));
  float sin_=m.z; vec3 ink=shade(n,F.y,sin_,onDark);
  float ga=cov*cl; col=vec4(ink*ga+col.rgb*(1.-ga),ga+col.a*(1.-ga));
  // What is still wet on the glass catches the light a moment longer.
  float glint=cov*(1.-cl)*(1.-smoothstep(.25,1.05,a))*(1.-uGone)*uHas;
  if(uLight<.5) col.rgb+=max(ink-uBase,0.)*glint*.3; else { float k=glint*.5*smoothstep(.55,1.,sin_); col=vec4(ink*k+col.rgb*(1.-k),k+col.a*(1.-k)); }

  // Scraps, and the shadow under them.
  vec4 sc=texture(uScr,uv); vec2 ss=vec2(-7.,15.)*uU/uSize; float shs=texture(uShd,uv+ss).g;
  float sk=shs*.5*(1.-sc.a); col=vec4(col.rgb*(1.-sk),sk+col.a*(1.-sk));
  col=sc+col*(1.-sc.a);

  // Tendrils ride over everything.
  float fs=s.a; float ax=max(fwidth(fs),.02); float cs=smoothstep(TH-ax,TH+ax,fs)*clamp(s.b*1.6,0.,1.);
  if(cs>.003){ vec2 e2=E; float gx=texture(uStr,uv+vec2(e2.x,0.)).r-texture(uStr,uv-vec2(e2.x,0.)).r, gy=texture(uStr,uv-vec2(0.,e2.y)).r-texture(uStr,uv+vec2(0.,e2.y)).r;
    vec3 ns=normalize(vec3(-gx*48.,-gy*48.,2.6*max(1.,uU))); vec3 c=shade(ns,s.r*48.,.5,max(onDark,sc.a>.5?0.:open)); col=vec4(c*cs+col.rgb*(1.-cs),cs+col.a*(1.-cs)); }
  o=col; }`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(t);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(p, s);
    p[t] = s;
  }
  gl.bindAttribLocation(p, 0, 'aP');
  gl.bindAttribLocation(p, 1, 'aS');
  gl.bindAttribLocation(p, 2, 'aR');
  gl.linkProgram(p);
  return p;
}

const COLS = 18, ROWS = 12;
export const MAX_SEGS = 4200;

export class Goo {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('half float');
    this.canvas = canvas;
    this.gl = gl;
    const parts = { map: [QUAD, MAP], strand: [STRAND_V, STRAND_F], hole: [HOLE_V, HOLE_F], scrap: [SCRAP_V, SCRAP_F], shade: [QUAD, SHADE], compose: [QUAD, COMPOSE] };
    this.p = {};
    // All five are handed over before any is asked about, so the driver can
    // build them side by side.
    for (const k in parts) this.p[k] = program(gl, ...parts[k]);
    this.u = {};
    this.segs = new Float32Array(MAX_SEGS * 8);

    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.inst = gl.createVertexArray();
    gl.bindVertexArray(this.inst);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.segBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.segs.byteLength, gl.DYNAMIC_DRAW);
    for (const i of [1, 2]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, (i - 1) * 16);
      gl.vertexAttribDivisor(i, 1);
    }

    this.cloth = gl.createVertexArray();
    gl.bindVertexArray(this.cloth);
    const v = [], idx = [];
    for (let y = 0; y <= ROWS; y++) for (let x = 0; x <= COLS; x++) v.push(x / COLS * 2 - 1, y / ROWS * 2 - 1);
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const a = y * (COLS + 1) + x, b = a + COLS + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    this.clothN = idx.length;
    gl.bindVertexArray(null);
    this.page = null;
  }

  check() {
    const { gl } = this;
    for (const k in this.p) {
      const p = this.p[k];
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(`${k}: ${gl.getProgramInfoLog(p)} ${gl.getShaderInfoLog(p[gl.VERTEX_SHADER]) || ''} ${gl.getShaderInfoLog(p[gl.FRAGMENT_SHADER]) || ''}`);
      }
      const u = this.u[k] = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name.replace('[0]', '')] = gl.getUniformLocation(p, name); }
    }
    this.checked = true;
  }

  target(name, w, h, half) {
    const { gl } = this;
    const old = this[name];
    if (old && old.w === w && old.h === h) return old;
    if (old) { gl.deleteTexture(old.tex); gl.deleteFramebuffer(old.fbo); }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`target ${name}`);
    return (this[name] = { tex, fbo, w, h });
  }

  size(w, h, ratio) {
    this.w = w; this.h = h; this.ratio = ratio;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    // About a texel to the CSS pixel, or thin hairs crawl on ordinary screens.
    const k = Math.min(1, Math.max(0.62, 1.05 / ratio)) * ratio;
    this.fine = 0.95 / k;
    this.target('strT', Math.round(w * k), Math.round(h * k), true);
    this.target('shdT', Math.round(w / 4), Math.round(h / 4), false);
    this.target('scrT', this.canvas.width, this.canvas.height, false);
  }

  /** Lay out where the flood will run. */
  begin({ x, y, unit, seed, far, look }) {
    const { gl, w, h } = this;
    if (!this.checked) this.check();
    this.run = { x, y, unit, look };
    const k = Math.min(1, 1500 / Math.max(w, h));
    const t = this.target('mapT', Math.round(w * k), Math.round(h * k), true);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.w, t.h);
    const u = this.u.map;
    gl.useProgram(this.p.map);
    gl.uniform2f(u.uSize, w, h);
    gl.uniform2f(u.uO, x, y);
    gl.uniform1f(u.uU, unit);
    gl.uniform1f(u.uSeed, seed);
    gl.uniform1f(u.uFar, far);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  picture(canvas) {
    const { gl } = this;
    if (this.page) gl.deleteTexture(this.page);
    this.page = null;
    if (!canvas) return;
    this.page = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.page);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    // The proof strip hangs off the bottom of the picture.
    this.pageY = canvas.height;
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** @param {{ t:number, span:number, full:number, gone:number, segs:number, scraps:any[], tugs:number[][], shake:[number,number] }} f */
  frame(f) {
    const { gl, w, h, run } = this;
    const { look } = run;

    // Strands and holes.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.strT.fbo);
    gl.viewport(0, 0, this.strT.w, this.strT.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(gl.MAX, gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    let u = this.u.hole;
    gl.useProgram(this.p.hole);
    gl.bindVertexArray(this.quad);
    gl.uniform2f(u.uSize, w, h);
    gl.uniform1f(u.uRough, look.rough);
    for (const s of f.scraps) {
      if (s.age < 0) continue;
      gl.uniform4f(u.uRect, ...s.rect);
      gl.uniform1f(u.uSeedP, s.seed);
      gl.uniform1f(u.uOpen, Math.min(1, s.age / 0.1));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (f.segs) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.segs, 0, f.segs * 8);
      gl.useProgram(this.p.strand);
      gl.uniform2f(this.u.strand.uSize, w, h);
      gl.uniform1f(this.u.strand.uMin, this.fine);
      gl.bindVertexArray(this.inst);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.segs);
    }
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Scraps.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scrT.fbo);
    gl.viewport(0, 0, this.scrT.w, this.scrT.h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    u = this.u.scrap;
    gl.useProgram(this.p.scrap);
    gl.bindVertexArray(this.cloth);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.page);
    gl.uniform1i(u.uPage, 3);
    gl.uniform1f(u.uHas, this.page ? 1 : 0);
    gl.uniform2f(u.uSize, w, h);
    gl.uniform1f(u.uU, run.unit);
    gl.uniform1f(u.uRough, look.rough);
    gl.uniform1f(u.uDarkPage, look.light ? 1 : 0);
    gl.uniform3fv(u.uFibre, look.fibre);
    gl.uniform2f(u.uO, run.x, run.y);
    for (const s of f.scraps) {
      if (s.age < 0 || s.age > s.dur + s.lag + 0.1) continue;
      gl.uniform4f(u.uRect, ...s.rect);
      gl.uniform2f(u.uGrip, ...s.grip);
      gl.uniform2f(u.uCtl, ...s.ctl);
      gl.uniform1f(u.uAge, s.age);
      gl.uniform1f(u.uDur, s.dur);
      gl.uniform1f(u.uLag, s.lag);
      gl.uniform1f(u.uSpin, s.spin);
      gl.uniform1f(u.uSeedP, s.seed);
      gl.drawElements(gl.TRIANGLES, this.clothN, gl.UNSIGNED_SHORT, 0);
    }

    // Their shadows.
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shdT.fbo);
    gl.viewport(0, 0, this.shdT.w, this.shdT.h);
    u = this.u.shade;
    gl.useProgram(this.p.shade);
    gl.uniform2f(u.uSize, w, h);
    gl.uniform1f(u.uU, run.unit);
    [[this.strT.tex, u.uStr], [this.scrT.tex, u.uScr]].forEach(([tex, loc], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, i);
    });
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Everything, onto the screen.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    u = this.u.compose;
    gl.useProgram(this.p.compose);
    [[this.mapT.tex, u.uMap], [this.strT.tex, u.uStr], [this.scrT.tex, u.uScr], [this.page, u.uPage], [this.shdT.tex, u.uShd]].forEach(([tex, loc], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, i);
    });
    gl.uniform2f(u.uSize, w, h);
    gl.uniform2f(u.uO, run.x, run.y);
    gl.uniform2f(u.uShake, ...f.shake);
    gl.uniform1f(u.uT, f.t);
    gl.uniform1f(u.uU, run.unit);
    gl.uniform1f(u.uHas, this.page ? 1 : 0);
    gl.uniform1f(u.uSpan, f.span);
    gl.uniform1f(u.uFull, f.full);
    gl.uniform1f(u.uGone, f.gone);
    gl.uniform1f(u.uDrain, f.drain);
    gl.uniform1f(u.uLight, look.light ? 1 : 0);
    gl.uniform1f(u.uScreen, look.screen);
    gl.uniform3fv(u.uBase, look.base);
    gl.uniform3fv(u.uSheenA, look.sheenA);
    gl.uniform3fv(u.uSheenB, look.sheenB);
    const tugs = new Float32Array(40);
    f.tugs.slice(0, 10).forEach((v, i) => tugs.set(v, i * 4));
    gl.uniform4fv(u.uTug, tugs);
    gl.uniform1i(u.uTugs, Math.min(10, f.tugs.length));
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  get lost() { return this.gl.isContextLost(); }

  dispose() {
    const x = this.gl.getExtension('WEBGL_lose_context');
    if (x) x.loseContext();
  }
}
