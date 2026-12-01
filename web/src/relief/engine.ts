import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export type ReliefTool = 'grab'|'stretch'|'rope'|'seam'|'squeeze'|'pillow'|'mallet'|'ball'|'spring'|'fan'|'magnet'|'confetti'|'paint'|'foam';
type Part = { body:CANNON.Body; mesh:THREE.Mesh; home:CANNON.Vec3; name:string };
const V=(x:number,y:number,z:number)=>new CANNON.Vec3(x,y,z);
const mat=(color:string,roughness=0.86)=>new THREE.MeshStandardMaterial({color,roughness});
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));

export class ReliefEngine {
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(34,1,.1,80);
  readonly renderer:THREE.WebGLRenderer;
  readonly world=new CANNON.World({gravity:V(0,-9.82,0)});
  readonly parts:Part[]=[];
  private host:HTMLElement; private raf=0; private resize?:ResizeObserver;
  private ray=new THREE.Raycaster(); private pointer=new THREE.Vector2(); private plane=new THREE.Plane(new THREE.Vector3(0,0,1),0);
  private selected:Part|null=null; private pointerDown=false; private last=0; private elapsed=0;
  private props:{body:CANNON.Body;mesh:THREE.Mesh;life:number}[]=[];
  private particles:{body:CANNON.Body;mesh:THREE.Mesh;life:number}[]=[];
  private ropes:CANNON.DistanceConstraint[]=[]; private seamOpen=false; private face?:THREE.CanvasTexture; private faceMesh?:THREE.Mesh;
  private faceImage?:HTMLImageElement; private faceCanvas=document.createElement('canvas');
  private tool:ReliefTool='grab'; private paused=false; private sound=true; private audio?:AudioContext;
  private quality:'auto'|'high'|'low'='auto'; private timeScale=1; private reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private floor:CANNON.Body; private dollGroup=new THREE.Group(); private dollMats={cloth:mat('#df9b68'),shirt:mat('#f1b9c5'),pants:mat('#85b6c5'),dark:mat('#563b38'),white:mat('#fff7eb'),eye:mat('#302b37'),cotton:mat('#fff2df'),red:mat('#e85b69')};
  constructor(host:HTMLElement){
    this.host=host; this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});
    this.renderer.setPixelRatio(Math.min(devicePixelRatio,this.reduced?1:1.7)); this.renderer.shadowMap.enabled=!this.reduced; this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace=THREE.SRGBColorSpace; this.renderer.toneMapping=THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure=1.12;
    this.renderer.domElement.className='relief-canvas'; this.renderer.domElement.setAttribute('aria-label','Interactive 3D ragdoll toy scene'); host.appendChild(this.renderer.domElement);
    this.scene.background=new THREE.Color('#f2e9e2'); this.scene.fog=new THREE.Fog('#f2e9e2',12,28);
    this.camera.position.set(5.8,4.5,10); this.camera.lookAt(0,1.65,0);
    this.scene.add(new THREE.HemisphereLight('#fff8ee','#a68c87',2.1));
    const key=new THREE.DirectionalLight('#fff1d9',3.2); key.position.set(-4,8,5); key.castShadow=true; key.shadow.mapSize.set(1024,1024); this.scene.add(key);
    const fill=new THREE.PointLight('#b9b5ff',65,16); fill.position.set(4,4,2); this.scene.add(fill);
    const floorMesh=new THREE.Mesh(new THREE.CircleGeometry(8,64),mat('#e6d9d1')); floorMesh.rotation.x=-Math.PI/2; floorMesh.position.y=-.08; floorMesh.receiveShadow=true; this.scene.add(floorMesh);
    const grid=new THREE.GridHelper(16,32,'#d8c8c0','#e2d5ce'); grid.position.y=-.065; (grid.material as THREE.Material).opacity=.35; (grid.material as THREE.Material).transparent=true; this.scene.add(grid);
    this.floor=new CANNON.Body({mass:0,shape:new CANNON.Plane(),material:new CANNON.Material({friction:.8,restitution:.18})}); this.floor.quaternion.setFromEuler(-Math.PI/2,0,0); this.world.addBody(this.floor);
    const back=new THREE.Mesh(new THREE.CircleGeometry(5,64),new THREE.MeshBasicMaterial({color:'#f8f0e9'})); back.position.set(0,3,-3.8); this.scene.add(back);
    this.scene.add(this.dollGroup); this.buildDoll();
    const solver=new CANNON.GSSolver(); solver.iterations=12; this.world.solver=solver; this.world.allowSleep=true;
    this.resize=new ResizeObserver(()=>this.onResize()); this.resize.observe(host); this.onResize();
    this.renderer.domElement.addEventListener('pointerdown',this.down); window.addEventListener('pointermove',this.move); window.addEventListener('pointerup',this.up);
    this.tick();
  }
  private body(shape:CANNON.Shape,mass:number,pos:CANNON.Vec3,material?:CANNON.Material){const b=new CANNON.Body({mass,shape,position:pos,material,linearDamping:.18,angularDamping:.28}); b.allowSleep=false; this.world.addBody(b); return b;}
  private addPart(name:string,pos:CANNON.Vec3,radius:number,color:THREE.Material,scale:THREE.Vector3):Part{
    const rounded=['head','neck','left-hand','right-hand','left-foot','right-foot'].includes(name); const shape:CANNON.Shape=rounded?new CANNON.Sphere(radius):new CANNON.Box(V(scale.x*.5,scale.y*.5,scale.z*.5)); const body=this.body(shape,name==='head'?1.2:1,pos,new CANNON.Material({friction:.65,restitution:.06}));
    const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,24,18),color); mesh.scale.copy(scale); mesh.castShadow=true; mesh.receiveShadow=true; this.dollGroup.add(mesh);
    const p={body,mesh,home:pos.clone(),name}; this.parts.push(p); return p;
  }
  private link(a:Part,b:Part,distance:number,force=1e5){const c=new CANNON.DistanceConstraint(a.body,b.body,distance,force); this.world.addConstraint(c);}
  private buildDoll(){
    this.parts.splice(0); this.dollGroup.clear();
    const cloth=this.dollMats.cloth, shirt=this.dollMats.shirt, pants=this.dollMats.pants, dark=this.dollMats.dark;
    const pelvis=this.addPart('pelvis',V(0,1.35,0),.34,pants,new THREE.Vector3(.82,.58,.48));
    const torso=this.addPart('torso',V(0,2.02,0),.43,shirt,new THREE.Vector3(.9,1.12,.56));
    const head=this.addPart('head',V(0,2.91,0),.39,cloth,new THREE.Vector3(1.08,1.08,.9));
    const neck=this.addPart('neck',V(0,2.48,0),.18,cloth,new THREE.Vector3(.62,.6,.62));
    const lu=this.addPart('left-arm',V(-.62,2.12,0),.19,cloth,new THREE.Vector3(.55,1.6,.55));
    const ll=this.addPart('left-hand',V(-.86,1.62,0),.16,cloth,new THREE.Vector3(.72,.75,.7));
    const ru=this.addPart('right-arm',V(.62,2.12,0),.19,cloth,new THREE.Vector3(.55,1.6,.55));
    const rl=this.addPart('right-hand',V(.86,1.62,0),.16,cloth,new THREE.Vector3(.72,.75,.7));
    const lt=this.addPart('left-leg',V(-.22,.92,0),.22,pants,new THREE.Vector3(.62,1.65,.64));
    const lf=this.addPart('left-foot',V(-.22,.35,.08),.17,dark,new THREE.Vector3(.95,.55,1.35));
    const rt=this.addPart('right-leg',V(.22,.92,0),.22,pants,new THREE.Vector3(.62,1.65,.64));
    const rf=this.addPart('right-foot',V(.22,.35,.08),.17,dark,new THREE.Vector3(.95,.55,1.35));
    this.link(pelvis,torso,.68); this.link(torso,neck,.38); this.link(neck,head,.47);
    this.link(torso,lu,.72); this.link(lu,ll,.53); this.link(torso,ru,.72); this.link(ru,rl,.53);
    this.link(pelvis,lt,.58); this.link(lt,lf,.59); this.link(pelvis,rt,.58); this.link(rt,rf,.59);
    this.addFace(head); this.faceMesh=new THREE.Mesh(new THREE.SphereGeometry(1,32,24),new THREE.MeshBasicMaterial({color:'#fff7eb'})); this.faceMesh.scale.set(.52,.28,.085); this.faceMesh.position.set(0,0,.97); head.mesh.add(this.faceMesh);
    const eye1=new THREE.Mesh(new THREE.SphereGeometry(.045,16,12),this.dollMats.eye); eye1.position.set(-.34,.07,.93); head.mesh.add(eye1);
    const eye2=eye1.clone(); eye2.position.x=.34;eye2.position.z=.93; head.mesh.add(eye2);
    const cheeks=new THREE.Mesh(new THREE.SphereGeometry(.06,16,12),mat('#ef9b9b')); cheeks.position.set(-.62,-.2,.88); head.mesh.add(cheeks); const cheek2=cheeks.clone(); cheek2.position.x=.62;cheek2.position.z=.88; head.mesh.add(cheek2);
    const mouth=new THREE.Mesh(new THREE.TorusGeometry(.07,.018,8,18,Math.PI),this.dollMats.dark); mouth.position.set(0,-.2,.96); mouth.rotation.z=Math.PI; head.mesh.add(mouth);
    const seam=new THREE.Mesh(new THREE.TorusGeometry(.72,.025,6,48),this.dollMats.red); seam.position.set(0,0,.53); torso.mesh.add(seam); seam.name='decorative-seam';
    const button=new THREE.Mesh(new THREE.SphereGeometry(.055,16,12),mat('#f7d67c')); button.position.set(0,-.08,.58); torso.mesh.add(button);
    // Soft silhouette accents
    const patch=new THREE.Mesh(new THREE.CircleGeometry(.16,32),mat('#e8a6ad')); patch.position.set(.38,.14,.57); torso.mesh.add(patch);
  }
  private addFace(_head:Part){/* face patch is created in buildDoll so a local photo can replace its material map */}
  private onResize=()=>{const w=Math.max(1,this.host.clientWidth),h=Math.max(1,this.host.clientHeight); this.camera.aspect=w/h; this.camera.updateProjectionMatrix(); this.renderer.setSize(w,h,false);};
  private down=(e:PointerEvent)=>{const r=this.renderer.domElement.getBoundingClientRect(); this.pointer.set(((e.clientX-r.left)/r.width)*2-1,-((e.clientY-r.top)/r.height)*2+1); this.ray.setFromCamera(this.pointer,this.camera);
    const hits=this.ray.intersectObjects(this.parts.map(p=>p.mesh),false); if(hits.length){const p=this.parts.find(x=>x.mesh===hits[0].object); if(p){this.selected=p;this.pointerDown=true;this.renderer.domElement.setPointerCapture(e.pointerId); if(this.tool==='seam')this.cutSeam(); else if(this.tool==='squeeze')this.squeeze(); else if(this.tool==='stretch')this.stretch(p); else if(this.tool==='paint')this.paint(); else if(this.tool==='rope')this.tie(); else if(this.tool==='confetti')this.burst(); else if(this.tool==='foam')this.foam(); else if(this.tool==='grab')this.soundTick(420);}} else this.useToolAt(e); };
  private move=(e:PointerEvent)=>{if(!this.pointerDown||!this.selected)return; const r=this.renderer.domElement.getBoundingClientRect(); this.pointer.set(((e.clientX-r.left)/r.width)*2-1,-((e.clientY-r.top)/r.height)*2+1); this.ray.setFromCamera(this.pointer,this.camera); const point=new THREE.Vector3(); this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,0,1),0),point); const b=this.selected.body; const target=V(clamp(point.x,-2.3,2.3),clamp(point.y,.25,4.5),0); const delta=target.vsub(b.position); b.applyForce(delta.scale(b.mass*18),b.position); };
  private up=()=>{this.pointerDown=false;this.selected=null;};
  private useToolAt(e:PointerEvent){if(this.tool==='pillow'||this.tool==='mallet'||this.tool==='ball'||this.tool==='spring')this.spawn(this.tool,e.clientX,e.clientY); else if(this.tool==='confetti')this.burst();}
  private stretch(p:Part){const dir=p.name.includes('left')?-.9:.9; p.body.applyImpulse(V(dir*2.8,1.2,0),p.body.position); this.soundTick(230);}
  private squeeze(){for(const p of this.parts){const toward=p.body.position.scale(-1); toward.y=0; p.body.applyForce(toward.scale(12),p.body.position);} this.burst(12); this.soundTick(180);}
  private tie(){if(this.ropes.length){this.ropes.forEach(c=>this.world.removeConstraint(c));this.ropes=[];return;} const a=this.parts.find(p=>p.name==='left-hand')!,b=this.parts.find(p=>p.name==='right-hand')!; const c=new CANNON.DistanceConstraint(a.body,b.body,1.1,18000); this.world.addConstraint(c); this.ropes.push(c); this.soundTick(320);}
  private cutSeam(){this.seamOpen=!this.seamOpen; const seam=this.dollGroup.getObjectByName('decorative-seam'); if(seam)seam.visible=!this.seamOpen; if(this.seamOpen){this.burst(26); for(let i=0;i<9;i++)this.spawnCotton();} else {this.soundTick(260);}}
  private paint(){const dot=new THREE.Mesh(new THREE.SphereGeometry(.12,12,10),this.dollMats.red); dot.position.set((Math.random()-.5)*.5,2.1,.48); this.dollGroup.add(dot); this.soundTick(260);}
  private foam(){for(let i=0;i<4;i++)this.spawnCotton();this.burst(8);}
  private spawnCotton(){const p=this.body(new CANNON.Sphere(.08),.08,V((Math.random()-.5)*.7,2+Math.random()*.7,.2)); p.velocity.set((Math.random()-.5)*2,2+Math.random()*2,1); const m=new THREE.Mesh(new THREE.SphereGeometry(.11,10,8),this.dollMats.cotton);m.castShadow=true;this.scene.add(m);this.particles.push({body:p,mesh:m,life:8});}
  private burst(n=24){if(this.reduced)return;for(let i=0;i<n;i++){const b=this.body(new CANNON.Sphere(.035),.025,V((Math.random()-.5)*.8,2+Math.random(),.2));b.velocity.set((Math.random()-.5)*4,Math.random()*4,Math.random()*2);const m=new THREE.Mesh(new THREE.BoxGeometry(.07,.07,.025),mat(['#f4b6b9','#f3d48a','#a9d9ce','#b8aaf1'][i%4]));this.scene.add(m);this.particles.push({body:b,mesh:m,life:3});}}
  private spawn(tool:string,x:number,y:number){const r=this.renderer.domElement.getBoundingClientRect();const nx=((x-r.left)/r.width)*2-1,ny=-((y-r.top)/r.height)*2+1;this.ray.setFromCamera(new THREE.Vector2(nx,ny),this.camera);const pos=new THREE.Vector3();this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,0,1),0),pos);const radius=tool==='pillow'?.38:tool==='mallet'?.25:.22;const shape:CANNON.Shape=tool==='pillow'?new CANNON.Box(V(.42,.2,.32)):tool==='mallet'?new CANNON.Cylinder(.14,.14,.72,12):tool==='spring'?new CANNON.Cylinder(.22,.22,.4,20):new CANNON.Sphere(radius);const b=this.body(shape,tool==='spring'?1.6:.7,V(clamp(pos.x,-3,3),Math.max(1.2,pos.y),.25));b.velocity.set((Math.random()-.5)*1,tool==='spring'?7:2,0);const geometry=tool==='pillow'?new THREE.BoxGeometry(.84,.4,.64):tool==='mallet'?new THREE.CylinderGeometry(.14,.14,.72,12):tool==='spring'?new THREE.TorusKnotGeometry(.2,.035,64,8,1,5):new THREE.SphereGeometry(radius,18,14);const m=new THREE.Mesh(geometry,mat(tool==='pillow'?'#f1b6c5':tool==='mallet'?'#b8aaf1':tool==='spring'?'#f1cc78':'#9dc9d1'));m.castShadow=true;this.scene.add(m);this.props.push({body:b,mesh:m,life:20});this.soundTick(330);}
  private tick=()=>{this.raf=requestAnimationFrame(this.tick);const now=performance.now(),dt=Math.min((now-this.last)/1000,.033)||.016;this.last=now;if(!this.paused){if(this.tool==='fan'){for(const p of this.parts)p.body.applyForce(V(2.8,0,0),p.body.position);}if(this.tool==='magnet'){const center=V(0,2,0);for(const p of this.props){const d=center.vsub(p.body.position);p.body.applyForce(d.scale(1.8),p.body.position);}}this.world.step(1/60,dt*this.timeScale,3);this.elapsed+=dt;}
    for(const p of this.parts){p.mesh.position.set(p.body.position.x,p.body.position.y,p.body.position.z);p.mesh.quaternion.set(p.body.quaternion.x,p.body.quaternion.y,p.body.quaternion.z,p.body.quaternion.w);}
    for(const p of [...this.props,...this.particles]){p.mesh.position.set(p.body.position.x,p.body.position.y,p.body.position.z);p.mesh.quaternion.set(p.body.quaternion.x,p.body.quaternion.y,p.body.quaternion.z,p.body.quaternion.w);p.life-=dt;if(p.life<=0){this.world.removeBody(p.body);this.scene.remove(p.mesh);this.props=this.props.filter(x=>x!==p);this.particles=this.particles.filter(x=>x!==p);}}
    this.dollGroup.rotation.y=Math.sin(this.elapsed*.35)*.035;this.renderer.render(this.scene,this.camera);
  };
  setTool(t:ReliefTool){this.tool=t;}
  setCharacter(name:string){const palette:Record<string,[string,string,string]>={MAMYK:['#df9b68','#f1b9c5','#85b6c5'],BÖPE:['#b99178','#e8d4bd','#a9b8a4'],BEEP:['#8bc9c4','#b7dce0','#657d9a'],MIYA:['#c5b5ed','#ead9f2','#a6b7d9'],JULDYZ:['#e6b2c1','#f4d48b','#9bbfd3']};const colors=palette[name]??palette.MAMYK;this.dollMats.cloth.color.set(colors[0]);this.dollMats.shirt.color.set(colors[1]);this.dollMats.pants.color.set(colors[2]);}
  clearFace(){this.face?.dispose();this.face=undefined;this.faceImage=undefined;if(this.faceMesh){const material=this.faceMesh.material as THREE.MeshBasicMaterial;material.map=null;material.color.set('#fff7eb');material.transparent=false;material.needsUpdate=true;}}
  reset(){this.ropes.forEach(c=>this.world.removeConstraint(c));this.ropes=[];for(const p of [...this.props,...this.particles]){this.world.removeBody(p.body);this.scene.remove(p.mesh);}this.props=[];this.particles=[];this.parts.forEach(p=>{p.body.position.copy(p.home);p.body.velocity.setZero();p.body.angularVelocity.setZero();p.body.quaternion.set(0,0,0,1);});if(this.seamOpen)this.cutSeam();this.dollGroup.rotation.set(0,0,0);}
  setQuality(q:'auto'|'high'|'low'){this.quality=q;this.renderer.setPixelRatio(Math.min(devicePixelRatio,q==='low'?1:q==='high'?2:1.5));this.onResize();}
  setSound(v:boolean){this.sound=v;}
  setTimeScale(v:number){this.timeScale=clamp(v,.15,1);}
  explode(){this.burst(72);for(let i=0;i<18;i++)this.spawnCotton();this.soundTick(95);}
  cottonStorm(){for(let i=0;i<36;i++)this.spawnCotton();this.soundTick(260);}
  setPaused(v:boolean){this.paused=v;}
  setFace(file:File){const url=URL.createObjectURL(file);const img=new Image();img.onload=()=>{this.faceImage=img;this.faceCanvas.width=512;this.faceCanvas.height=512;const c=this.faceCanvas.getContext('2d')!;c.clearRect(0,0,512,512);const s=Math.max(512/img.width,512/img.height);c.drawImage(img,(512-img.width*s)/2,(512-img.height*s)/2,img.width*s,img.height*s);this.face?.dispose();this.face=new THREE.CanvasTexture(this.faceCanvas);this.face.colorSpace=THREE.SRGBColorSpace;if(this.faceMesh){const material=this.faceMesh.material as THREE.MeshBasicMaterial;material.map=this.face;material.color.set('#ffffff');material.transparent=true;material.needsUpdate=true;}URL.revokeObjectURL(url);};img.src=url;}
  private soundTick(freq:number){if(!this.sound)return;try{this.audio??=new AudioContext();const o=this.audio.createOscillator(),g=this.audio.createGain();o.frequency.value=freq;o.type='sine';g.gain.setValueAtTime(.035,this.audio.currentTime);g.gain.exponentialRampToValueAtTime(.001,this.audio.currentTime+.12);o.connect(g);g.connect(this.audio.destination);o.start();o.stop(this.audio.currentTime+.13);}catch{}}
  dispose(){cancelAnimationFrame(this.raf);this.resize?.disconnect();this.renderer.domElement.removeEventListener('pointerdown',this.down);window.removeEventListener('pointermove',this.move);window.removeEventListener('pointerup',this.up);this.world.bodies.slice().forEach(b=>this.world.removeBody(b));this.renderer.dispose();this.face?.dispose();this.audio?.close();this.host.removeChild(this.renderer.domElement);}
}
