// All GLSL lives here. Facades, road paint, windows and street-lamp pools are procedural: no texture files to lose.
const HEAD = `#version 300 es
precision highp float;
layout(std140) uniform Frame {
  mat4 VP, SM;
  vec4 eye;     // xyz, time
  vec4 sun;     // direction to light, night 0..1
  vec4 sunCol;  // rgb, clear-air fog density
  vec4 amb;     // rgb, fog-bank density
  vec4 fog;     // rgb, fog-bank front (world x)
  vec4 headP;   // player headlights: position, on
  vec4 headD;   // direction
  mat4 SM2;     // the wide shadow map
};
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ return vnoise(p)*.55+vnoise(p*2.1+7.)*.3+vnoise(p*4.3+3.)*.15; }
`;
const LIGHT = `
uniform highp sampler2DShadow uShadow, uShadow2;
// Two shadow maps: a sharp one round the player and a wide one for the blocks and hills beyond. Both softened.
const vec2 TAPS[12]=vec2[](vec2(-.33,-.41),vec2(.59,-.22),vec2(.05,.11),vec2(-.71,.27),vec2(.31,.66),vec2(-.19,.83),vec2(.93,.29),vec2(-.88,-.35),vec2(.14,-.92),vec2(.66,-.73),vec2(-.56,-.83),vec2(-.45,.48));
float wide(vec3 p, vec3 n){
  vec4 q=SM2*vec4(p+n*.7,1.); vec3 s=q.xyz*.5+.5;
  if(any(lessThan(s.xy,vec2(.01)))||any(greaterThan(s.xy,vec2(.99)))||s.z>1.) return 1.;
  float e=.75/2048., v=0.;
  v+=texture(uShadow2,vec3(s.xy+vec2(-e,-e),s.z)); v+=texture(uShadow2,vec3(s.xy+vec2(e,-e),s.z));
  v+=texture(uShadow2,vec3(s.xy+vec2(-e,e),s.z)); v+=texture(uShadow2,vec3(s.xy+vec2(e,e),s.z));
  vec2 k=abs(s.xy-.5)*2.; return mix(v*.25,1.,smoothstep(.8,.98,max(k.x,k.y)));
}
float shadow(vec3 p, vec3 n){
  vec4 q=SM*vec4(p+n*.12,1.); vec3 s=q.xyz*.5+.5; vec2 k=abs(s.xy-.5)*2.; float edge=smoothstep(.82,.97,max(k.x,k.y));
  if(edge>=1.||s.z>1.) return wide(p,n);
  float a=h21(gl_FragCoord.xy)*6.283, ca=cos(a), sa=sin(a), v=0.; mat2 m=mat2(ca,sa,-sa,ca)*(2.6/2048.);
  for(int i=0;i<12;i++) v+=texture(uShadow,vec3(s.xy+m*TAPS[i],s.z));
  return edge>0.?mix(v/12.,wide(p,n),edge):v/12.;
}
vec3 lit(vec3 a, vec3 n, vec3 p, float gloss){
  vec3 v=normalize(eye.xyz-p); float nl=max(dot(n,sun.xyz),0.), sh=nl>0.?shadow(p,n):0.;
  vec3 c=a*(amb.rgb*(.62+.38*n.y)+sunCol.rgb*nl*sh);
  c+=a*sunCol.rgb*.09*max(0.,-n.y*.3+.5);
  if(gloss>0.){ vec3 h=normalize(v+sun.xyz); c+=sunCol.rgb*sh*pow(max(dot(n,h),0.),60.)*gloss*1.6;
    float fr=pow(1.-max(dot(n,v),0.),4.); c+=fog.rgb*gloss*(.06+.6*fr); }
  if(headP.w>0.){ vec3 d=p-headP.xyz; float l=length(d); d/=l; float k=smoothstep(.80,.97,dot(d,headD.xyz));
    c+=a*vec3(1.,.93,.78)*k*headP.w*9./(1.+l*l*.012+l*.15)*max(.25,dot(n,-d)); }
  return c;
}
float bank(vec3 p){ float w=smoothstep(fog.w+650.,fog.w-250.,p.x+140.*vnoise(p.xz*.006+eye.w*.02));
  return w*exp(-max(p.y-14.,0.)/22.); }
vec3 air(vec3 c, vec3 p){
  vec3 d=p-eye.xyz; float l=length(d); d/=l;
  float k=l*sunCol.w; float b=(bank(p)+bank(eye.xyz)+bank(mix(p,eye.xyz,.5)))*.333*amb.w*l;
  vec3 f=fog.rgb+sunCol.rgb*.22*pow(max(dot(d,sun.xyz),0.),6.);
  return mix(c,f,1.-exp(-k*k-b));
}
vec4 done(vec3 c, vec3 p){ c=air(c,p); c*=1.12; c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); return vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),1.); }
vec3 lin(vec3 c){ return c*c; }
`;

// --- ground --------------------------------------------------------------------
export const terrainVS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec3 aC;
out vec3 vP,vN,vC; void main(){ vP=aP; vN=aN; vC=aC; gl_Position=VP*vec4(aP,1.); }`;
export const terrainFS = HEAD + LIGHT + `
in vec3 vP,vN,vC; out vec4 o;
void main(){ float n=fbm(vP.xz*.11), m=vnoise(vP.xz*1.7); vec3 c=vC*(.72+.42*n+.16*m);
  o=done(lit(lin(c),normalize(vN),vP,0.),vP); }`;

// --- roads, kerbs, sidewalks ------------------------------------------------------
export const roadVS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aU; layout(location=2) in vec4 aN; uniform sampler2D uEdges;
out vec3 vP,vN; out vec2 vU; flat out vec4 vI,vJ; flat out float vK;
void main(){ int i=int(aU.z+.5)*2; vI=texelFetch(uEdges,ivec2(i%512,i/512),0); i++; vJ=texelFetch(uEdges,ivec2(i%512,i/512),0); vP=aP; vU=aU.xy; vK=aN.w; vN=aN.xyz; gl_Position=VP*vec4(aP,1.); }`;
export const roadFS = HEAD + LIGHT + `
in vec3 vP,vN; in vec2 vU; flat in vec4 vI,vJ; flat in float vK; out vec4 o; uniform vec2 uOut[16]; uniform int uOutN; uniform sampler2D uAsphalt;
// vU: metres right of centre, metres along. vI: half width, length, trim at each end (-99 where the road runs on). vJ: lamp phase, flags, sidewalk width.
// flags: 1 cable, 2 bridge, 4/8 crosswalk at A/B, 16 brick, 32 one-way, 64 freeway, 128 alley, 256 centre bus lanes. vK: 0 road, 1 sidewalk, 2 kerb, 3 concrete
float line(float x,float c,float w){ float f=fwidth(x)*.75+.001; return (1.-smoothstep(w-f,w+f,abs(x-c)))*min(1.,w/f); }
void main(){
  float d=vU.x, s=vU.y, hw=vI.x, L=vI.y, ad=abs(d); int fl=int(vJ.y+.5); vec3 n=normalize(vN);
  float grain=vnoise(vP.xz*9.), big=fbm(vP.xz*.35); vec3 c; float gloss=0.;
  if(vK<.5){
    // Photographed stones, sampled twice at two sizes and angles so the tile does not show.
    float stone=texture(uAsphalt,vP.xz/1.9).r, broad=texture(uAsphalt,mat2(.8,.6,-.6,.8)*vP.xz/17.).r;
    c=vec3(.235,.24,.25)*(.86+.24*big)*(1.+(stone-.5)*.55+(broad-.5)*.4);
    // Trench repairs, darker and smoother, and here and there a manhole in the lane.
    vec2 cell=vec2(floor(s/13.),floor(d/3.2)); float hp=h21(cell+vI.y);
    if(hp<.11){ vec2 q=vec2(s-(cell.x+.5)*13.,d-(cell.y+.5)*3.2), e=abs(q)-vec2(1.+3.*h21(cell.yx+3.),.55+.8*h21(cell+7.)); float out_=max(e.x,e.y);
      c*=1.-(.2-.1*step(.055,hp))*(1.-smoothstep(-.02,.02,out_)); c*=1.-.3*(1.-smoothstep(.015,.04,abs(out_))); }
    float k=floor(s/27.); vec2 mh=vec2(s-(k+.3+.4*h21(vec2(k,vI.y)))*27.,abs(d)-1.7); float rr=length(mh);
    if(rr<.45&&hw>4.&&h21(vec2(k*3.,vI.y+1.))<.6){ float ring=step(.34,rr), tread=step(.5,fract((mh.x+mh.y)*7.))*step(.5,fract((mh.x-mh.y)*7.)); c=mix(vec3(.2,.19,.18)*(.85+.45*tread),vec3(.13),ring); gloss+=.12; }
    if((fl&2)!=0) c=vec3(.30,.30,.30)*(.9+.2*grain);
    if((fl&16)!=0){ vec2 g=vP.xz*vec2(1.6,3.2); g.x+=.5*step(.5,fract(g.y*.5)); vec2 q=abs(fract(g)-.5); c=vec3(.60,.31,.24)*(.8+.35*h21(floor(g)))*(1.-.35*smoothstep(.40,.48,max(q.x,q.y))*exp(-length(vP-eye.xyz)*.05)); }
    float a=s-vI.z, b=L-vI.w-s, in0=min(a,b);           // distance inside each stop line
    if((fl&256)!=0&&in0>0.&&ad>.3&&ad<3.5) c=vec3(.50,.14,.11)*(.75+.5*stone)*(.9+.2*broad);
    if((fl&256)!=0&&in0>0.) c=mix(c,vec3(.86),line(ad,3.6,.09)*.85);
    if(in0>0.){
      float past=smoothstep(5.,5.3,in0), dash=step(fract((s+vJ.x)/9.),.42); bool one=(fl&32)!=0, fwy=(fl&64)!=0, aly=(fl&128)!=0; float m=0.; vec3 pc=vec3(.86);
      if(fwy){ if(hw>8.){ c=mix(c,vec3(.55),line(d,0.,.28)); m=max(line(ad,3.75,.07),line(ad,7.2,.07))*dash; c=mix(c,vec3(.85,.62,.13),line(ad,.6,.07)); } else if(hw>5.) m=line(d,0.,.07)*dash; m=max(m,line(ad,hw-.35,.07)); past=0.; }
      else if(one){ if(hw>8.) m=max(line(ad,3.5,.06),line(d,0.,.06))*dash*past; else if(hw>5.) m=line(d,0.,.06)*dash*past; }
      else if(hw>8.){ m=line(ad,.16,.055); c=mix(c,vec3(.85,.62,.13),m*past*.9); m=line(ad,3.6,.06)*dash*past; }
      else if(hw>5.){ m=0.; c=mix(c,vec3(.85,.62,.13),max(line(ad,.14,.05),0.)*past*.85); }
      if(hw>5.) m=max(m,line(ad,hw-2.1,.045)*past*.5*step(fract((s+vJ.x)/5.8),.12));
      c=mix(c,pc,m*.85);
      bool za=(fl&4)!=0, zb=(fl&8)!=0; float q=1e3; if(za) q=a; if(zb) q=min(q,b);
      if(q<4.6&&ad<hw-.3){ float z=step(.6,q)*step(q,3.2)*step(fract(d/1.1),.52); z=max(z,line(q,4.1,.16)); c=mix(c,vec3(.8),z*.8); }
    }
    if((fl&1)!=0){ float r=ad; float t=max(line(r,1.05,.05),line(r,2.15,.05)); c=mix(c,vec3(.55,.55,.56),t); c=mix(c,vec3(.05),line(r,1.6,.04)); gloss=t*.5; }
    gloss+=.05;
  } else if(vK>2.5){ c=vec3(.58,.57,.54)*(.88+.16*big+.08*grain); }
  else if(vK<1.5){ // sidewalk
    vec2 g=vec2(ad-hw,s); float j=max(line(fract(g.y/1.5)*1.5,.75,.02),line(fract(g.x/1.5)*1.5,.75,.02));
    c=vec3(.60,.585,.55)*(.86+.2*big+.08*grain)*(1.-j*.3);
    if((fl&2)!=0) c=vec3(.56,.17,.09);
  } else { c=vec3(.52,.51,.49)*(.9+.2*grain);
    float z=h21(floor(vec2(s/14.,hw))); if(z<.12) c=vec3(.62,.12,.10); else if(z>.93) c=vec3(.75,.75,.72); }
  c=lit(lin(c),n,vP,gloss);
  if(sun.w>.02&&(fl&(2|16))==0){ float u=s+vJ.x-3., k=floor(u/30.+.5); float side=mod(k,2.)<.5?-1.:1.; vec2 q=vec2(d-side*(hw-1.2), u-k*30.); float fz=(fl&64)!=0?.55:1.;
    float on=1.; for(int i=0;i<uOutN;i++) if(abs(distance(vP.xz,uOut[i])-length(q))<.35) on=0.;   // this lamp has been knocked down
    c+=on*fz*lin(vK>.5?vec3(.6):vec3(.4))*vec3(1.,.72,.38)*sun.w*1.5/(1.+dot(q,q)*.045); }
  o=done(c,vP); }`;

// --- buildings: instanced boxes with procedural facades ------------------------------
export const buildVS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
layout(location=4) in vec4 i0; layout(location=5) in vec4 i1; layout(location=6) in vec4 i2; layout(location=7) in vec2 i3;
out vec3 vP; flat out vec3 vN,vL; out vec2 vU; flat out vec4 vC; flat out vec3 vS;
void main(){
  vec3 sz=vec3(i1.x,i1.w-i1.z,i1.y); vec3 l=aP*sz; vec2 R=i0.zw;                  // R = (cos,sin) of heading
  vP=vec3(i0.x+R.x*l.x-R.y*l.z, i1.z+l.y, i0.y+R.y*l.x+R.x*l.z);
  vec3 n=normalize(aN/sz); vL=n; vN=vec3(R.x*n.x-R.y*n.z,n.y,R.y*n.x+R.x*n.z);
  bool side=abs(n.x)>abs(n.z); vU=vec2(side?l.z:l.x, vP.y-i3.y); vC=i2; vS=vec3(side?sz.z:sz.x,i3.x,i1.w-i3.y);
  gl_Position=VP*vec4(vP,1.); }`;
/** Real outlines: ordinary triangles that hand the facade shader the same things the boxes do. */
export const shapeVS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec4 aN; layout(location=4) in vec4 aU; layout(location=5) in vec4 aC; layout(location=6) in vec4 aS;
out vec3 vP; flat out vec3 vN,vL; out vec2 vU; flat out vec4 vC; flat out vec3 vS;
void main(){ vP=aP; vN=normalize(aN.xyz); vL=aN.y>.5?vec3(0.,1.,0.):aN.w>.5?vec3(0.,0.,-1.):vec3(1.,0.,0.);
  vU=vec2(aU.x,aP.y-aU.z); vS=vec3(aU.y,aS.x,aU.w-aU.z); vC=vec4(aC.rgb,floor(aC.a*255.+.5)); gl_Position=VP*vec4(vP,1.); }`;
export const buildFS = HEAD + LIGHT + `
in vec3 vP; flat in vec3 vN,vL; in vec2 vU; flat in vec4 vC; flat in vec3 vS; out vec4 o;
float rect(vec2 p, vec2 h, vec2 f){ vec2 q=smoothstep(-f,f,h-abs(p)); return q.x*q.y; }
// A window set back into the wall. q is where the eye meets the wall's surface, d the eye ray and s the direction to the sun
// in the wall's own axes (along, up, out). The ray either lands on a side of the recess or goes on to the sash and glass,
// and through the glass into a room faked as a box.
const float DEPTH=.24;
struct Pane { vec3 wall; float glass, sash, room; };
Pane recess(vec2 q, vec2 h, vec3 d, vec3 s, vec3 trim, float seed, vec2 f, float arch){
  float into=max(-d.z,.06); vec2 p=q+d.xy/into*DEPTH;
  Pane o=Pane(vec3(0.),0.,0.,0.);
  vec2 over=abs(p)-h;
  if(max(over.x,over.y)>0.){                                       // a side, the sill or the head of the recess
    bool side=over.x*abs(d.y)>over.y*abs(d.x);
    if(over.x>0.&&over.y<=0.) side=true; if(over.y>0.&&over.x<=0.) side=false;
    o.wall=trim*(side?.66:(p.y>0.?.45:1.08));
    return o;
  }
  // The head and one side of the recess throw their shadow on the glass.
  vec2 lit=p+s.xy/max(s.z,.05)*DEPTH; float dark=max(smoothstep(-f.x,f.x,abs(lit.x)-h.x),smoothstep(-f.y,f.y,abs(lit.y)-h.y));
  float bar=1.-rect(p,h-.075,f);                                    // the frame
  bar=max(bar,rect(vec2(0.,p.y-arch),vec2(h.x,.035),f));            // the rail between the two sashes
  if(h.x>.8) bar=max(bar,rect(vec2(p.x,0.),vec2(.035,h.y),f));      // a mullion in wide ones
  o.sash=bar; o.glass=1.-bar; o.room=dark;
  o.wall=mix(trim,vec3(.93,.92,.9),.6)*(1.-.45*dark);
  return o;
}
void main(){
  int st=int(vC.a+.5); vec3 base=vC.rgb, c=base, n=vN; float gloss=0.; vec3 glow=vec3(0.); float seed=vS.y;
  bool front=vL.z<-.5; float night=sun.w; vec3 v=normalize(vP-eye.xyz);
  if(vL.y>.3){ c=st==8?base:mix(vec3(.36,.35,.34),base,.18)*(.8+.35*vnoise(vP.xz*.6)); if(st==6)c=base; }
  else if(st==6){ c=base; } else if(st==8){ c=min(base*2.1,1.); }
  else if(st>=9){                                                              // a storefront: 9 shelves, 10 car showroom, 11 tables, 12 service counter
    if(front){
      vec2 f=(fwidth(vU)+.0005)*.7; float W=vS.x, x=vU.x, y=vU.y, far=clamp(f.x*3.-.2,0.,1.);
      vec3 frame=mix(base*.45,vec3(.9,.88,.84),step(.6,fract(seed*5.3)));
      float side=seed>.5?1.:-1., dx=x-side*(W*.5-.72);
      float opening=rect(vec2(x,y-1.35),vec2(W*.5-.17,.95),f), door=rect(vec2(dx,y-1.15),vec2(.48,1.15),f);
      c=y<.4?base*.38:base*.8; c=mix(c,vec3(.74,.71,.66),rect(vec2(abs(x)-W*.5+.07,y-1.25),vec2(.08,1.25),f));
      float mx=abs(fract(x/1.25+.5)-.5)*1.25, bars=max(rect(vec2(mx,0.),vec2(.035,1.),f),rect(vec2(0.,y-1.85),vec2(W,.03),f));
      float glass=max(opening*(1.-bars),door)*(1.-rect(vec2(abs(dx)-.48,y-1.15),vec2(.05,1.15),f));
      c=mix(c,frame,max(opening,rect(vec2(dx,y-1.15),vec2(.55,1.22),f)));
      // Inside: shelves of goods under warm light, behind a reflection of the sky.
      vec2 cell=floor(vec2(x/.2,(y-.1)/.42)); float item=h21(cell+floor(seed*911.)), shelf=step(fract((y-.1)/.42),.72)*step(y,1.9);
      vec3 goods=mix(vec3(.24,.19,.15),.35+.5*vec3(h21(cell+3.),h21(cell+7.),h21(cell+11.)),shelf*step(.3,item)*(1.-far));
      float fr=.12+.6*pow(1.-abs(dot(v,n)),3.); vec3 pane=mix(goods*.75,vec3(.5,.6,.7),fr);
      if(st==10){                                                              // a pale floor and one car side on
        float L=min(W*.42,1.7), lower=rect(vec2(x,y-.88),vec2(L,.24),f), cab=rect(vec2(x+L*.08,y-1.3),vec2(L*.52-(y-1.12)*.45,.19),f);
        float tyre=smoothstep(.31+f.x,.31-f.x,length(vec2(abs(x)-L*.66,y-.66)));
        goods=mix(vec3(.5,.5,.52),vec3(.72,.71,.69),step(y,.75)); vec3 paint=.12+.75*vec3(h21(vec2(seed*31.)),h21(vec2(seed*57.)),h21(vec2(seed*83.)));
        goods=mix(goods,paint,max(lower,cab)); goods=mix(goods,vec3(.16,.2,.25),cab*rect(vec2(x+L*.08,y-1.32),vec2(L*.4-(y-1.12)*.4,.12),f)); goods=mix(goods,vec3(.05),tyre); pane=mix(goods,vec3(.5,.6,.7),fr);
      }
      if(st==11){                                                              // diners at small tables under pendant lamps
        float u=x+seed*3., t=(fract(u/1.3)-.5)*1.3, who=h21(vec2(floor(u/1.3),seed*71.));
        goods=mix(vec3(.30,.16,.10),vec3(.50,.33,.18),step(1.25,y))*(.85+.3*h21(vec2(seed,3.)));
        float table=max(rect(vec2(t,y-1.02),vec2(.34,.035),f),rect(vec2(t,y-.72),vec2(.035,.3),f));
        float body=max(rect(vec2(abs(t)-.42,y-1.15),vec2(.13,.24),f),smoothstep(.12+f.x,.12-f.x,length(vec2(abs(t)-.42,y-1.52))))*step(.35,who);
        goods=mix(goods,vec3(.10,.08,.09)+.16*who,body); goods=mix(goods,vec3(.86,.78,.62),table);
        goods=mix(goods,vec3(1.,.85,.55),smoothstep(.09+f.x,.09-f.x,length(vec2(t,y-2.02)))); goods=mix(goods,vec3(.1),rect(vec2(t,y-2.2),vec2(.012,.12),f)); pane=mix(goods,vec3(.5,.6,.7),fr);
      }
      if(st==12){                                                              // a pale room: counter, and frames or mirrors on the wall
        float u=x+seed*3., t=(fract(u/1.1)-.5)*1.1;
        goods=mix(vec3(.55,.53,.50),vec3(.72,.74,.74),h21(vec2(seed,9.)));
        goods=mix(goods,vec3(.30,.42,.52),rect(vec2(t,y-1.62),vec2(.26,.34),f)); goods=mix(goods,base*.8+.1,rect(vec2(x,y-.75),vec2(W*.36,.3),f)); pane=mix(goods,vec3(.5,.6,.7),fr);
      }
      c=mix(c,pane*mix(1.,.5,night),glass); gloss=glass*.6; glow+=vec3(1.,.76,.46)*(goods+.25)*glass*night*(st==10?.45:.7);
      float band=rect(vec2(0.,y-2.78),vec2(W*.5-.06,.29),f); c=mix(c,base,band); glow+=lin(base)*band*night*.5;
      c=mix(c,vec3(.74,.71,.66),rect(vec2(0.,y-3.08),vec2(W,.05),f));
    } else c=base*.7;
  }
  else {
    float F=(st==0||st==7)?3.8:3.2, W=st==0?2.6:st==7?1.9:st==1?2.7:st==4?3.6:st==5?2.4:2.3;
    float n0=max(1.,floor(vS.x/W+.5)); W=vS.x/n0; vec2 g=vec2((vU.x+vS.x*.5)/W, vU.y/F); vec2 id=floor(g); vec2 q=(fract(g)-.5)*vec2(W,F);
    vec2 fw=fwidth(vU)+.0005; float far=clamp(max(fw.x/W,fw.y/F)*1.6-.25,0.,1.); vec2 f=fw*.7;
    float r=h21(id+floor(seed*997.)), r2=h21(id.yx+floor(seed*313.)); vec2 h=vec2(W*.3,F*.3); vec3 trim=mix(base,vec3(.95),.55);
    if(st==0) h=vec2(W*.34,F*.34); if(st==7) h=vec2(W*.46,F*.44); if(st==4) h=vec2(W*.4,F*.33); if(st==2) h=vec2(.55,.95);
    bool blank=!front&&(st==2||st==3||st==5)&&vL.z<.5;                       // party walls have few windows
    c*=.93+.1*vnoise(vP.xy*vec2(.5,2.)+vP.z)-.1*smoothstep(3.,0.,vU.y);
    if(st==4) c*=.9+.12*step(.5,fract(vU.y*2.5+.5*step(.5,fract(vU.x*.8))));
    if(st==3||st==2){ if(st==2) c*=1.-.13*step(fract(vU.y*3.5),.16)*(1.-far); }
    float win=0., frame=0.; bool top=vU.y>vS.z-.5;
    // The wall's own axes: along it, up, and out of it.
    vec3 px=dFdx(vP), py=dFdy(vP); vec3 T=normalize(px*dFdy(vU).y-py*dFdx(vU).y+vec3(1e-6)); if(dot(T,px*dFdx(vU).x+py*dFdy(vU).x)<0.) T=-T;
    vec3 ray=vec3(dot(v,T),v.y,dot(v,n)), sunl=vec3(dot(sun.xyz,T),sun.y,dot(sun.xyz,n));
    float deep=st==7?0.:1.-far; bool punched=false;
    if(vU.y>F&&!top){ if(!(blank&&r>.22)){ win=rect(q,h,f); frame=rect(q,h+vec2(.14,.14),f)-win; punched=true; } if(st==7) frame=0.; }
    else if(vU.y>0.&&front&&!top){                                             // ground floor, street side
      if(st==5||st==1||st==0||st==7){ float sh=rect(vec2(fract(g.x*.5)-.5,0.)*vec2(W*2.,1.)+vec2(0.,vU.y-1.45),vec2(W*.92,1.15),f); win=sh; r=.0; frame=0.;
        if(st==5&&vU.y>2.75){ c=mix(vec3(.75,.2,.16),vec3(.14,.3,.36),step(.5,seed)); glow+=c*night*.7; win=0.; }
        if(st==5) glow+=vec3(1.,.75,.45)*sh*night*.55; }
      else if(st==4){ float d=rect(vec2(q.x,vU.y-1.4),vec2(W*.42,1.4),f); c=mix(c,vec3(.35,.38,.4)*(.8+.3*step(.5,fract(vU.y*3.))),d*step(.45,r)); }
      else if(st==3){ float d=rect(vec2(vU.x-vS.x*.2,vU.y-1.15),vec2(1.35,1.15),f); c=mix(c,trim*(.85+.12*step(.5,fract(vU.y*1.8))),d); win=0.;
        float e=rect(vec2(vU.x+vS.x*.28,vU.y-1.1),vec2(.55,1.1),f); c=mix(c,vec3(.32,.2,.14),e); glow+=vec3(1.,.7,.4)*e*night*.4*step(.4,seed); }
      else { float e=rect(vec2(vU.x+vS.x*.24,vU.y-2.),vec2(.5,1.15),f); c=mix(c,vec3(.25,.12,.1)+seed*.2,e);
        float w=rect(vec2(vU.x-vS.x*.2,vU.y-1.7),vec2(1.1,.8),f); win=w; frame=rect(vec2(vU.x-vS.x*.2,vU.y-1.7),vec2(1.25,.95),f)-w; }
    }
    c=mix(c,trim,clamp(frame,0.,1.)*(st==0?.25:.8));
    float pane=1., shade=0.;
    if(punched){
      // A sill standing proud of the wall, with its shadow under it, and a lintel over.
      float below=q.y+h.y;
      c=mix(c,trim*1.12,rect(vec2(q.x,below+.13),vec2(h.x+.2,.07),f)*deep);
      c*=1.-.35*rect(vec2(q.x-clamp(-sunl.x*.2,-.12,.12),below+.27),vec2(h.x+.17,.08),f+.02)*deep;
      c=mix(c,trim*.92,rect(vec2(q.x,q.y-h.y-.16),vec2(h.x+.14,.06),f)*deep*float(st!=0&&st!=4));
    }
    if(win>0.&&deep>0.&&(punched||frame>0.)){
      Pane w=recess(q-(punched?vec2(0.):vec2(vU.x-vS.x*.2,vU.y-1.7)-q),punched?h:vec2(1.1,.8),ray,sunl,trim,seed,f,(st==2||st==4)?.12:-.05);
      vec3 solid=w.wall; pane=mix(1.,w.glass,deep); shade=w.room*deep;
      c=mix(c,solid,win*(1.-w.glass)*deep);
    }
    if(win>0.){
      vec3 rf=reflect(v,n); float fr=.25+.75*pow(1.-abs(dot(v,n)),3.); vec3 sky=mix(vec3(.30,.36,.42),vec3(.62,.72,.80),clamp(rf.y*1.5+.3,0.,1.));
      vec3 gl=mix(vec3(.10,.13,.16),sky,fr*(st==7?.95:.7)); if(st==7) gl*=mix(vec3(.75,.9,1.),vec3(.9,1.,.95),seed);
      if(st!=7&&st!=4&&st!=0){ gl=mix(gl,vec3(.8,.76,.68),step(.2,q.y+.2*r)*step(.55,r2)*.6); }
      // Indoors: a ceiling light, a floor, furniture against the back wall.
      vec3 inside=vec3(0.); if(deep>0.){ vec2 p=(punched?q:vec2(vU.x-vS.x*.2,vU.y-1.7)); vec3 d=ray; d.z=min(d.z,-.06);
        vec2 half_=vec2(W*.5,F*.5); vec2 t2=(sign(d.xy)*half_-p)/(d.xy+sign(d.xy)*1e-4); float tb=2.2/-d.z, t=min(tb,min(t2.x,t2.y)); vec2 hit=p+d.xy*t; float back=-d.z*t/2.2;
        float tone=t==t2.y?(d.y>0.?.95:.35):t==t2.x?.6:.75-.4*step(hit.y,-F*.14)*step(abs(hit.x-(r2-.5)*W*.5),W*.28);
        inside=mix(vec3(.55,.42,.3),vec3(.42,.46,.52),r2)*tone*(1.-.35*back); }
      gl=mix(gl,inside*.55,(1.-fr)*.7*deep*float(st!=7));
      gl*=1.-.4*shade;
      c=mix(c,gl*mix(1.,.35,night),win*pane); gloss=win*pane*.7;
      float on=step(r,(st==0||st==7)?.42:.36); vec3 warm=mix(vec3(1.,.72,.38),vec3(.95,.92,.8),step(.6,r2)); if(st==0||st==7) warm=mix(vec3(1.,.88,.66),vec3(.8,.92,1.),step(.7,r2));
      glow+=warm*win*pane*mix(vec3(1.),inside*1.9,deep*.8)*mix(on,.32,far)*night*(.10+.55*r2*r2)*(vU.y>F?1.:.55);
    }
    glow+=lin(base)*vec3(1.,.66,.34)*night*.35*exp(-max(vU.y,0.)*.28);
  }
  o=done(lit(lin(c),n,vP,gloss)+glow,vP); }`;

// --- vehicles, people, trees, landmarks: instanced meshes ---------------------------------
export const modelVS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; layout(location=2) in vec4 aC;
layout(location=4) in mat4 iM; layout(location=8) in vec4 iT; layout(location=9) in vec4 iP;
out vec3 vP,vN; flat out vec4 vC,vT,vQ;
void main(){ vec3 p=aP; if(aC.a>6.5&&aC.a<7.5){ float w=eye.w*1.6+iM[3].x*.3; p.xz+=vec2(sin(w+p.y),cos(w*.8+p.y))*.02*p.y; }
  vec4 w=iM*vec4(p,1.); vP=w.xyz; mat3 m=mat3(iM); vec3 s=vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])); vN=m*(aN/s);
  vC=aC; vT=iT; vQ=iP; gl_Position=VP*w; }`;
export const modelFS = HEAD + LIGHT + `
in vec3 vP,vN; flat in vec4 vC,vT,vQ; out vec4 o;
// material in vC.a: 0 plain 1 paint 2 glass 3 headlight 4 taillight 5/6 beacon 7 foliage 8 lamp 10 matte tint. vQ: lights, brake, beacon, damage/windows
void main(){
  int m=int(vC.a+.5); vec3 n=normalize(vN), c=vC.rgb, glow=vec3(0.); float gloss=0.;
  if(m==1){ c=vT.rgb*vC.rgb; gloss=.3; c=mix(c,vec3(.10,.09,.08),vQ.w*(.35+.65*vnoise(vP.xy*3.+vP.z*2.))); }
  else if(m==2){ c=vec3(.07,.09,.11); gloss=1.; }
  else if(m==3){ c=vec3(.75); glow=vec3(1.,.95,.8)*(.25+vQ.x*2.2); }
  else if(m==4){ c=vec3(.5,.05,.05); glow=vec3(1.,.06,.03)*(.12+vQ.x*.5+vQ.y*1.6); }
  else if(m==5||m==6){ float t=fract(eye.w*2.2+(m==5?0.:.5)); c=m==5?vec3(.6,.08,.08):vec3(.08,.15,.6); glow=(m==5?vec3(1.,.05,.05):vec3(.1,.25,1.))*(vQ.z>.5?4.*step(t,.45)+.2:.15); }
  else if(m==7){ c=vC.rgb*vT.rgb*(.85+.45*vnoise(vP.xz*2.+vP.y*2.)); glow=lin(c)*(amb.rgb*.3+sunCol.rgb*.13); }   // light through leaves
  else if(m==8){ glow=vec3(1.,.74,.42)*(.1+sun.w*3.)*(1.-vQ.w); }
  else if(m==10){ c=vT.rgb*vC.rgb; glow=c*vT.a*sun.w;
    if(vQ.w>0.&&abs(n.y)<.75){ float a=abs(n.x)>abs(n.z)?vP.z:vP.x; vec2 g=vec2(a/2.4,vP.y/3.6), w=fwidth(g); float far=clamp(max(w.x,w.y)*1.6-.25,0.,1.);
      vec2 q=abs(fract(g)-.5); float k=(1.-smoothstep(.32-w.x,.32+w.x,q.x))*(1.-smoothstep(.26-w.y,.26+w.y,q.y)); k=mix(k,.35,far);
      c=mix(c,vec3(.16,.20,.24),k*.75*vQ.w); gloss=k*.5; glow+=vec3(1.,.84,.6)*k*sun.w*mix(step(h21(floor(g)),.45),.45,far)*.7; } }
  if(m==1||m==2){ vec3 v=normalize(eye.xyz-vP), rf=reflect(-v,n); float fr=.04+.5*pow(1.-max(dot(n,v),0.),4.);
    vec3 env=mix(amb.rgb*.18,fog.rgb*.95+amb.rgb*.1,smoothstep(-.06,.1,rf.y)); env=mix(env,amb.rgb*.75,smoothstep(.15,.75,rf.y)); glow+=lin(env)*fr*(m==2?1.:.8); }
  o=done(lit(lin(c),n,vP,gloss)+glow,vP); }`;
export const depthFS = `#version 300 es
precision mediump float; void main(){}`;

// --- sea and sky --------------------------------------------------------------------------
export const waterVS = HEAD + `
layout(location=0) in vec2 aP; out vec3 vP; void main(){ vP=vec3(aP.x*6000.+eye.x,0.,aP.y*6000.+eye.z); gl_Position=VP*vec4(vP,1.); }`;
export const waterFS = HEAD + LIGHT + `
in vec3 vP; out vec4 o;
void main(){ vec3 v=normalize(eye.xyz-vP); float l=length(eye.xyz-vP), k=1./(1.+l*.004), t=eye.w; vec2 p=vP.xz;
  float e=.35, a=fbm(p*.09+t*.12)*2.+vnoise(p*.7-t*.6)*.5; vec2 g=vec2(fbm((p+vec2(e,0))*.09+t*.12)*2.+vnoise((p+vec2(e,0))*.7-t*.6)*.5-a, fbm((p+vec2(0,e))*.09+t*.12)*2.+vnoise((p+vec2(0,e))*.7-t*.6)*.5-a);
  vec3 n=normalize(vec3(-g.x*1.1*k,1.,-g.y*1.1*k)); float fr=.03+.97*pow(1.-max(dot(n,v),0.),5.);
  vec3 c=mix(lin(vec3(.10,.29,.34))*(amb.rgb+sunCol.rgb*.5),fog.rgb*.95,fr); c+=sunCol.rgb*pow(max(dot(n,normalize(v+sun.xyz)),0.),220.)*3.;
  o=done(c,vP); }`;
export const skyVS = HEAD + `
out vec2 vU; void main(){ vU=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); gl_Position=vec4(vU,1.,1.); }`;
export const skyFS = HEAD + LIGHT + `
in vec2 vU; out vec4 o; uniform mat4 uInv; uniform vec3 uZen;
void main(){ vec4 q=uInv*vec4(vU,1.,1.); vec3 d=normalize(q.xyz/q.w-eye.xyz); float y=max(d.y,0.), sd=max(dot(d,sun.xyz),0.);
  vec3 c=mix(fog.rgb,uZen,1.-exp(-y*4.2)); c+=sunCol.rgb*(.22*pow(sd,6.)*(1.-y*.6)+step(.9994,sd)*12.*(1.-sun.w*.6)+.5*pow(sd,350.));
  if(d.y>.01){ vec2 p=d.xz/(d.y+.12)*1.1+eye.w*.004; float k=smoothstep(.52,.85,fbm(p)*.75+fbm(p*2.7)*.3); c=mix(c,(sunCol.rgb*.38+amb.rgb*.9),k*.6*smoothstep(.0,.2,d.y));
    vec2 s=d.xz/(1.+d.y)*160.; float r=h21(floor(s)); c+=smoothstep(.7,1.,sun.w)*(1.-k)*step(.992,r)*smoothstep(.4,.0,length(fract(s)-.5))*.9*smoothstep(.05,.3,d.y); }
  float b=bank(vec3(eye.x+d.x*300.,eye.y+d.y*160.,eye.z))*amb.w*150.; c=mix(c,fog.rgb,1.-exp(-b*(1.-y)));
  c*=1.12; c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); o=vec4(pow(clamp(c,0.,1.),vec3(1./2.2)),1.); }`;

// --- sprites: smoke, sparks, glows, markers ------------------------------------------------
export const spriteVS = HEAD + `
layout(location=0) in vec2 aP; layout(location=4) in vec4 iA; layout(location=5) in vec4 iC; layout(location=6) in vec2 iK; uniform vec4 uR,uU;
out vec2 vU; flat out vec4 vC; flat out float vK; out vec3 vP;
void main(){ vU=aP*2.; vC=iC; vK=iK.x; vec3 p=iA.xyz; float w=iA.w;
  if(iK.x>1.5&&iK.x<2.5){ p+=vec3(aP.x*w,(aP.y+.5)*iK.y,0.)*vec3(uR.x,1.,0.)+vec3(0.,0.,aP.x*w*uR.z); } else if(iK.x<1.5) p+=(uR.xyz*aP.x+uU.xyz*aP.y)*w;
  else{ float c=cos(iC.r), s=sin(iC.r); p+=vec3(c*aP.x*w+s*aP.y*iC.g, sin(iC.b)*aP.y*iC.g, s*aP.x*w-c*aP.y*iC.g); }
  vP=p; gl_Position=VP*vec4(p,1.); if(iK.x>.5&&iK.x<1.5) gl_Position.z-=.0006*gl_Position.w; if(iK.x>2.5) gl_Position.z-=.0004*gl_Position.w; }`;
export const spriteFS = HEAD + LIGHT + `
in vec2 vU; flat in vec4 vC; flat in float vK; in vec3 vP; out vec4 o;
// kind 0 smoke, 1 glow (additive), 2 beam (additive column), 3 the soft dark patch under something standing on the ground, 4 skid mark
void main(){ float r=length(vU), a;
  if(vK<.5){ a=smoothstep(1.,.2,r)*vC.a*(.6+.6*vnoise(vU*2.+vP.xz)); vec3 c=vC.rgb*(amb.rgb+sunCol.rgb*.4); c=air(c,vP); o=vec4(pow(c,vec3(.45))*a,a); }
  else if(vK<1.5){ a=pow(max(1.-r,0.),2.4)*vC.a; o=vec4(vC.rgb*a*exp(-length(vP-eye.xyz)*sunCol.w*.6),0.); }
  else if(vK>3.5){ a=vC.a*smoothstep(1.,.5,abs(vU.x))*(.75+.25*vnoise(vP.xz*5.))*exp(-length(vP-eye.xyz)*.006); o=vec4(vec3(.012)*a,a); }
  else if(vK>2.5){ vec2 q=vU*vU; a=vC.a*smoothstep(1.,.25,sqrt(q.x*q.x+q.y*q.y))*exp(-length(vP-eye.xyz)*.006); o=vec4(0.,0.,0.,a); }
  else { a=(1.-abs(vU.x))*(.5-.5*vU.y)*vC.a; o=vec4(vC.rgb*a,0.); } }`;

// --- ambient occlusion: how hemmed in each pixel is, worked out from the depth buffer -------------
export const screenVS = `#version 300 es
out vec2 vU; void main(){ vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); vU=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;
export const aoFS = `#version 300 es
precision highp float; in vec2 vU; out vec4 o; uniform highp sampler2D uDepth; uniform vec4 uProj;   // x and y scale, near, far
vec3 at(vec2 u){ vec2 size=vec2(textureSize(uDepth,0)); u=(floor(u*size)+.5)/size;       // the middle of a texel, or rounding stripes the ground
  float z=-2.*uProj.z*uProj.w/((uProj.w+uProj.z)-(texture(uDepth,u).r*2.-1.)*(uProj.w-uProj.z)); return vec3((u*2.-1.)/uProj.xy*-z,z); }
void main(){
  vec2 size=vec2(textureSize(uDepth,0)), px=1./size, uv=(floor(vU*size)+.5)/size; vec3 p=at(uv); float dist=-p.z;
  if(dist>140.){ o=vec4(1.); return; }
  vec3 l=p-at(uv-vec2(px.x,0.)), r=at(uv+vec2(px.x,0.))-p, d=p-at(uv-vec2(0.,px.y)), u=at(uv+vec2(0.,px.y))-p;
  vec3 n=normalize(cross(abs(l.z)<abs(r.z)?l:r, abs(d.z)<abs(u.z)?d:u));
  const float R=1.1; vec2 rad=min(R*uProj.xy*.5/dist, vec2(.12));
  float a=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.0058))))*6.283, occ=0.;
  for(int i=0;i<14;i++){ float t=(float(i)+.5)/14., g=a+float(i)*2.4; vec3 v=at(uv+vec2(cos(g),sin(g))*rad*t)-p; float len=length(v)+1e-4;
    occ+=max(0.,dot(n,v)/len-.08)*smoothstep(R*1.6,R*.4,len); }
  o=vec4(1.-clamp(occ/14.*2.1,0.,.8)*smoothstep(140.,60.,dist)); }`;
export const aoApplyFS = `#version 300 es
precision highp float; in vec2 vU; out vec4 o; uniform sampler2D uAO;
void main(){ vec2 px=1./vec2(textureSize(uAO,0)); float a=0.; for(int i=0;i<4;i++) for(int j=0;j<4;j++) a+=texture(uAO,vU+(vec2(i,j)-1.5)*px).r; o=vec4(vec3(a/16.),1.); }`;
export const copyFS = `#version 300 es
precision mediump float; in vec2 vU; out vec4 o; uniform sampler2D uImage; void main(){ o=texture(uImage,vU); }`;
