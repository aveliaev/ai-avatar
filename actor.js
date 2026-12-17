// Portrait camera calibrated to this photograph. The animation uses an articulated
// mesh, perspective and neural expression frames, all rendered on the device.
const clamp=x=>Math.min(1,Math.max(0,x));
function smooth(a,b,n){const t=clamp((n-a)/(b-a));return t*t*(3-2*t)}
const sin=Math.sin;
const vs=`#version 300 es
precision highp float;
layout(location=0) in vec2 grid;
uniform vec3 angles;
uniform vec3 motion;
uniform vec4 state;
out vec2 uv;
out vec2 face;
float gauss(vec2 p){return exp(-dot(p,p));}
void main(){
  vec2 size=vec2(2500.,3125.);
  uv=grid;
  vec2 pos=uv*size;
  vec2 local=pos-vec2(252.3734,509.54936);
  face=mat2(.9916,.129,-.129,.9916)*local/3.515625;
  // Preserve the photographed neck, head tilt and perspective at rest.
  float jaw=gauss(vec2((pos.x-1280.)/308.,0.));
  float head=1.-smoothstep(1490.+307.*jaw,1880.+258.*jaw,pos.y);
  float shoulders=smoothstep(.62,.75,uv.y)*(1.-smoothstep(.80,1.,uv.y));
  // Rounded surface with a smooth depth falloff towards the ears and temples.
  vec2 c=face-vec2(262.,233.);
  vec2 q=c/vec2(141.,211.);
  float dome=1.-dot(q,q);
  float z=382.*sqrt(.5*(dome+sqrt(dome*dome+.042))+.025)
    +98.*gauss((c-vec2(-13.,49.))/vec2(23.,34.))
    +35.*gauss((abs(c-vec2(-7.,47.))-vec2(66.,0.))/vec2(43.,38.))
    +61.*gauss((c-vec2(-11.,127.))/vec2(59.,71.));
  // The atlas already moves the lower lip. Transfer the load to the chin
  // below it, with a stationary upper jaw and a soft falloff at the neck.
  float mandible=state.z*smoothstep(336.,373.,face.y)*(1.-smoothstep(402.,454.,face.y))
    *(1.-smoothstep(39.,122.,abs(face.x-254.)));
  pos+=vec2(.129,.9916)*mandible;
  z-=.15*mandible;
  vec3 p=vec3(pos-vec2(1280.,1350.),z);
  vec3 s=sin(angles), co=cos(angles);
  vec3 r=p;
  r.xz=mat2(co.x,-s.x,s.x,co.x)*r.xz;
  r.yz=mat2(co.y,-s.y,s.y,co.y)*r.yz;
  r.xy=mat2(co.z,s.z,-s.z,co.z)*r.xy;
  r.xy*=3600./(3600.-(r.z-p.z));
  pos+=head*(r.xy-p.xy+motion.xy);
  pos+=vec2((pos.x-1316.)*.003,-6.)*motion.z*shoulders*(1.-head);
  vec2 screen=(pos/size-vec2(.5,.509))*1.23;
  gl_Position=vec4(screen*vec2(2.,-2.),0.,1.);
}`;
const fs=`#version 300 es
precision highp float;
uniform sampler2D photo;
uniform sampler2D lips;
uniform sampler2D eyes;
uniform vec4 weights;
uniform vec4 state;
in vec2 uv;
in vec2 face;
out vec4 color;
vec3 eyeRow(vec2 v,float col,float row){
  vec2 a=(v+vec2(floor(col),row))/vec2(5.,3.);
  return mix(texture(eyes,a).rgb,texture(eyes,a+vec2(.2,0.)).rgb,fract(col));
}
vec3 mouthRow(vec2 v,float col,float row){
  vec2 a=(v+vec2(floor(col),row))/vec2(15.,4.);
  return mix(texture(lips,a).rgb,texture(lips,a+vec2(1./15.,0.)).rgb,fract(col));
}
void main(){
  // Position the supplied HEIC foreground in the original portrait camera.
  vec2 texcoord=(uv*vec2(2500.,3125.)-vec2(-33.702,632.815))/vec2(2768.101,2561.536);
  if(texcoord.y<=0.||texcoord.y>=1.){color=vec4(0.);return;}
  vec4 pixel=texture(photo,texcoord);
  // Tighten the soft edge of the supplied matte, keeping fine hair.
  vec2 texel=texcoord*vec2(1954.,1808.);
  float hair=1.-smoothstep(230.,400.,texel.y);
  float alpha=smoothstep(.64-.25*hair,.985,pixel.a)*smoothstep(0.,4.,texel.y);

  vec3 rgb=pixel.rgb/max(.001,pixel.a);
  // Re-sample just inside the silhouette on the transition pixels, so
  // highlights from the room never mix into the transparent boundary.
  vec2 gradient=vec2(dFdx(pixel.a),dFdy(pixel.a));
  vec2 dUV=dFdx(texcoord)*gradient.x+dFdy(texcoord)*gradient.y;
  if(alpha<.001){color=vec4(0.);return;}
  if(pixel.a<.997){
    vec2 inset=dUV/max(length(dUV),.0000001);
    vec4 inside=texture(photo,texcoord+inset*vec2(.004,.0043));
    rgb=mix(rgb,inside.rgb/max(.001,inside.a),inside.a*(1.-smoothstep(.88,.997,pixel.a)));
  }
  vec2 m=(face-vec2(144.,258.))/vec2(224.,192.);
  if(state.w>0.001&&all(greaterThan(m,vec2(.001)))&&all(lessThan(m,vec2(.999)))){
    // Only animate the lips. Keep the nose, cheeks and chin in the photograph.
    vec2 delta=(face-vec2(252.,332.))/vec2(75.,43.);
    float mask=1.-smoothstep(.59,1.,length(delta));
    float col=state.x;
    vec3 part=mouthRow(m,col,0.)*weights.x+mouthRow(m,col,1.)*weights.y+
              mouthRow(m,col,2.)*weights.z+mouthRow(m,col,3.)*weights.w;
    // Let the speech envelope return to the original photo between phrases.
    rgb=mix(rgb,part,mask*state.w);
  }
  vec2 e=(face-vec2(120.,154.))/vec2(272.,120.);
  if(state.y>.001&&all(greaterThan(e,vec2(.002)))&&all(lessThan(e,vec2(.998)))){
    // Apply just the eyelids during a blink. The open eyes are always original.
    vec2 eyelid=vec2(abs(face.x-256.)-52.,face.y-232.)/vec2(49.,26.);
    float mask=1.-smoothstep(.53,1.,length(eyelid));
    rgb=mix(rgb,eyeRow(e,state.y,0.),mask*smoothstep(0.,1.15,state.y));
  }
  color=vec4(rgb*alpha,alpha);
}`;
function meshRenderer(canvas,imgs){
  const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,powerPreference:'low-power'});
  if(!gl)return planar(canvas,imgs);
  const program=gl.createProgram();
  for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const sh=gl.createShader(type);
    gl.shaderSource(sh,src);gl.compileShader(sh);
    if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program,sh);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const us={};
  for(const name of ['angles','motion','weights','state','photo','lips','eyes'])us[name]=gl.getUniformLocation(program,name);
  const w=112,h=140, coords=[],idx=[];
  for(let y=0;y<=h;y++)for(let x=0;x<=w;x++){
    coords.push(x/w,y/h);
    if(x<w&&y<h){
      const a=y*(w+1)+x, b=a+w+1;
      idx.push(a,a+1,b,b,a+1,b+1);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(coords),gl.STATIC_DRAW);
  gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  imgs.forEach((img,i)=>{
    gl.activeTexture(gl.TEXTURE0+i);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.uniform1i(us[['photo','lips','eyes'][i]],i);
  });
  return ({angles,motion,weights,state})=>{
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.uniform3fv(us.angles,angles);gl.uniform3fv(us.motion,motion);
    gl.uniform4fv(us.weights,weights);gl.uniform4fv(us.state,state);
    gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_SHORT,0);
  };
}

// Continuity for browsers without GPU acceleration.
function planar(canvas,[stage,mouth,eyes]){
  const width=Math.max(448,Math.min(800,Math.round((canvas.clientWidth||canvas.width)*1.5/4)*4));
  canvas.width=width;canvas.height=width*1.25;
  const ctx=canvas.getContext('2d',{alpha:true,willReadFrequently:true});
  // Match the WebGL alpha threshold once before the fallback starts.
  const matte=document.createElement('canvas');
  matte.width=stage.naturalWidth;matte.height=stage.naturalHeight;
  const cut=matte.getContext('2d',{willReadFrequently:true});
  cut.drawImage(stage,0,0);
  const rgba=cut.getImageData(0,0,matte.width,matte.height);
  for(let y=0;y<matte.height;y++){
    const edge=.39+.25*smooth(230,400,y);
    for(let i=4*y*matte.width+3,stop=4*(y+1)*matte.width;i<stop;i+=4){
      const alpha=rgba.data[i];
      if(alpha>0&&alpha<255)rgba.data[i]=Math.round(255*smooth(edge,.985,alpha/255)*smooth(0,4,y));
    }
  }
  cut.putImageData(rgba,0,0);
  const source=document.createElement('canvas');
  source.width=matte.width;source.height=matte.height;
  const layer=source.getContext('2d',{willReadFrequently:true});
  layer.drawImage(matte,0,0);
  function patch(img,w,h,x,y){
    const part=document.createElement('canvas');part.width=w;part.height=h;
    const px=part.getContext('2d');
    const mask=document.createElement('canvas');
    mask.width=w;mask.height=h;
    const feather=mask.getContext('2d');
    function oval(cx,cy,rx,ry,radius){
      feather.save();feather.translate(cx,cy);feather.scale(rx,ry);
      const grad=feather.createRadialGradient(0,0,radius,0,0,1);
      grad.addColorStop(0,'#000');grad.addColorStop(1,'#0000');
      feather.fillStyle=grad;feather.fillRect(-1,-1,2,2);
      feather.restore();
    }
    if(img===mouth)oval(108,74,75,43,.59);
    else for(const i of [84,188])oval(i,78,49,26,.53);
    return (items,amount)=>{
      px.globalCompositeOperation='source-over';
      px.clearRect(0,0,w,h);
      let total=0;
      function add(row,col,weight){
        if(weight<.0005)return;
        total+=weight;px.globalAlpha=weight/total;
        px.drawImage(img,col*w,row*h,w,h,0,0,w,h);
      }
      for(const [row,col,weight] of items){
        const left=Math.floor(col),blend=col-left;
        add(row,left,weight*(1-blend));
        add(row,left+1,weight*blend);
      }
      px.globalAlpha=1;px.globalCompositeOperation='destination-in';
      px.drawImage(mask,0,0);
      layer.globalAlpha=amount;layer.drawImage(part,x,y);
    }
  }
  const lower=patch(mouth,224,192,144,258),upper=patch(eyes,272,120,120,154);
  const sx=2768.101/source.width,sy=2561.536/source.height;
  const xs=[0,540,655,765,845,910,980,1070,1170,1290,1390,1954];
  const ys=[0,170,310,410,520,635,685,728,772,812,864,906,955,1060,1808];
  const grid=ys.map(v=>xs.map(u=>{
    const x=u*sx-33.702,y=v*sy+632.815;
    const side=smooth(195,425,Math.abs(x-1310));
    const head=1-smooth(1750-200*side,2120-355*side,y);
    const rx=x,ry=y;
    const r2=((rx-1280)/446)**2+((ry-1280)/650)**2;
    const z=115+292*Math.max(0,1-r2)+68*Math.exp(-(((rx-1300)/112)**2+((ry-1395)/150)**2));
    const fx=(.9916*(x-252.3734)-.129*(y-509.54936))/3.515625;
    const fy=(.129*(x-252.3734)+.9916*(y-509.54936))/3.515625;
    const chin=smooth(336,373,fy)*(1-smooth(402,454,fy))*(1-smooth(39,122,Math.abs(fx-254)));
    return {u,v,x,y,rx,ry,z,head,chin,X:x,Y:y};
  }));
  function tri(a,b,c,pad){
    const w=b.u-a.u,h=c.v-a.v;
    const d=pad/Math.min(Math.abs(w),Math.abs(h));
    ctx.save();
    ctx.transform((b.X-a.X)/w,(b.Y-a.Y)/w,(c.X-a.X)/h,(c.Y-a.Y)/h,a.X,a.Y);
    ctx.beginPath();
    ctx.moveTo(-d*w,-d*h);ctx.lineTo(w*(1+3*d),-d*h);ctx.lineTo(-d*w,h*(1+3*d));
    ctx.closePath();ctx.clip();
    const u=Math.min(a.u,b.u)-pad*4,v=Math.min(a.v,c.v)-pad*4;
    const dw=Math.abs(w)+pad*8,dh=Math.abs(h)+pad*8;
    ctx.drawImage(source,u,v,dw,dh,u-a.u,v-a.v,dw,dh);
    ctx.restore();
  }
  return({angles,motion,weights,state})=>{
    layer.resetTransform();layer.globalCompositeOperation='source-over';
    layer.clearRect(510,140,780,870);layer.drawImage(matte,510,140,780,870,510,140,780,870);
    layer.save();layer.beginPath();layer.rect(510,140,780,870);layer.clip();
    layer.globalCompositeOperation='source-atop';
    layer.setTransform(1/sx,0,0,1/sy,33.702/sx,-632.815/sy);
    layer.transform(3.48609,-.45352,.45352,3.48609,252.3734,509.54936);
    if(state[3]>.001)lower(weights.map((n,i)=>[i,state[0],n]),state[3]);
    if(state[1]>.001)upper([[0,state[1],1]],smooth(0,1.15,state[1]));
    layer.restore();
    const [yaw,pitch,roll]=angles,[dx,dy,breath]=motion;
    const c=Math.cos(roll),s=Math.sin(roll);
    for(const row of grid)for(const p of row){
      const x=(p.rx-1280)*Math.cos(yaw)+p.z*Math.sin(yaw);
      const y=(p.ry-1350)*Math.cos(pitch)+p.z*Math.sin(pitch);
      const h=p.head;
      p.X=p.x+h*(1280+c*x-s*y+dx-p.x)+(1-h)*.004*(p.x-1310)*breath+.129*p.chin*state[2];
      p.Y=p.y+h*(1350+s*x+c*y+dy-p.y)-(1-h)*7*breath+.9916*p.chin*state[2];
    }
    ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);
    const f=canvas.width/2500*1.23;
    ctx.setTransform(f,0,0,f,canvas.width/2-1250*f,canvas.height/2-1590.625*f);
    const pad=1.15/(f*sx);
    for(let j=1;j<ys.length;j++)for(let i=1;i<xs.length;i++){
      if(ys[j]<=740&&(xs[i]<=540||xs[i-1]>=1390))continue;
      const a=grid[j-1][i-1],b=grid[j-1][i],c=grid[j][i-1],d=grid[j][i];
      tri(a,b,c,pad);tri(d,c,b,pad);
    }
  };
}

// The neural poses light both sets of incisors equally even on open vowels.
// Apply occlusion inside the moving mouth once per pose, before interpolation.
// The lips, original still photo and the upper teeth retain their texture.
function shadeCavity(atlas){
  if(typeof document==='undefined'||!atlas.naturalWidth)return atlas;
  const layer=document.createElement('canvas');
  layer.width=atlas.naturalWidth;layer.height=atlas.naturalHeight;
  const ctx=layer.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(atlas,0,0);
  const frame=ctx.getImageData(0,0,layer.width,layer.height);
  const data=frame.data;
  for(let row=0;row<4;row++)for(let col=2;col<15;col++){
    const amount=smooth(1,10,col)*(row===2 ? .29 : row===3 ? .43 : .66);
    for(let y=68;y<94;y++)for(let x=68;x<149;x++){
      const i=4*((row*192+y)*layer.width+col*224+x);
      const edge=(x-108)/39;
      const inner=(1-smooth(38,54,data[i]-data[i+1]))*(1-smooth(.62,1,Math.abs(edge)));
      const depth=y-72+2.7*edge*edge+(row===1?1.1:0);
      const shadow=amount*inner*smooth(-1,3,depth)*(1-smooth(13,20,depth));
      data[i]*=1-.76*shadow;data[i+1]*=1-shadow;data[i+2]*=1-.91*shadow;
    }
  }
  ctx.putImageData(frame,0,0);
  return layer;
}

export async function makeActor(canvas,read){
  const imgs=await Promise.all(['cutout.webp','mouth.webp','eyes.webp'].map(async name=>{
    const image=new Image();image.src=name;await image.decode();return image;
  }));
  imgs[1]=shadeCavity(imgs[1]);
  const render=meshRenderer(canvas,imgs);
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  let last=-1000,nextBlink=1.95,blinkStart=-2;
  let nod=0,turn=0,amount,wasTalking=false,start=performance.now();
  let lastPose={},release=null;
  function frame(ms) {
    requestAnimationFrame(frame);
    const t=(ms-start)/1000;
    const {pose:sample,mode,headMotion}=read(t,ms);
    const pose=mode==='speaking'&&sample?sample:{};
    const live=mode==='speaking';
    // While talking, draw on every display refresh (also 90/120 Hz).
    // Only idle frames are rate-limited. Release smoothly after interruption.
    if(!live&&!wasTalking&&!release&&t<nextBlink&&t-blinkStart>.26&&Math.abs(turn)+Math.abs(nod)<.02&&ms-last<1000/30-1.6)return;
    if(live){lastPose=pose;release=null}
    else if(wasTalking)release={pose:lastPose,at:ms};
    if(release){
      const blend=1-smooth(0,96,ms-release.at);
      for(const key of ['open','round','wide','teeth','energy','jaw'])pose[key]=(release.pose[key]||0)*blend;
      if(!blend)release=null;
    }
    const dt=Math.min(.06,Math.max(0,(ms-last)/1000));
    last=ms;
    if(t>nextBlink){blinkStart=t;nextBlink=t+2.55+Math.random()*4.25}
    const blinkT=t-blinkStart;
    let blink=blinkT<.084?smooth(0,.084,blinkT):1-smooth(.097,.225,blinkT);
    const ease=(a,b,k)=>a+(1-Math.exp(-dt*k))*(b-a);
    wasTalking=live;
    const target=headMotion==='still'?0:headMotion==='expressive'?1.8:1;
    amount=ease(amount??target,target,6);
    // Let a cancelled gesture settle instead of snapping back to centre.
    turn=ease(turn,pose.turn||0,live?19:7);
    nod=ease(nod,pose.nod||0,live?22:9);
    const {open=0,round=0,wide=0,teeth=0,jaw=0}=pose;
    const r=.94*smooth(.19,.80,round),s=(1-r)*.63*smooth(.27,.88,wide),d=(1-r-s)*.76*smooth(.31,.82,teeth);
    const weights=[1-r-s-d,r,s,d];
    const a=reduce.matches?0:1;
    const h=a*amount;
    // Full neutral pose is the HEIC camera. No constant oscillation,
    // straightening or compensating yaw when this person is at rest.
    const angles=[h*.036*turn,h*.027*nod,-h*.006*turn];
    const breath=.83*sin(1.48*t)+.17*sin(2.96*t-.8);
    const motion=[h*5*turn,h*2*nod,a*.52*breath];
    const aperture=.79*open+.105*teeth*(1-open);
    // A brief closure between vowels is still part of the same gesture.
    // Use the slower jaw envelope so lip detail doesn't flash at each seal.
    const mix=smooth(.024,.225,jaw*.80+aperture*.44);
    const state=[14*clamp(aperture),a*blink*3.999,27*clamp(jaw),mix];
    render({angles,motion,weights,state});
  }
  requestAnimationFrame(frame);
}
