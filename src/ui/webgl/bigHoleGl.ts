/**
 * O buraco negro grande da Home: disco de gás com fios, anel de fótons e névoa, num canvas só dele.
 */
import type { HoleColors } from "./blackHoleGl";

export type BigHoleColors = HoleColors;

/** O que não muda enquanto o buraco existe. */
export interface BigHoleShape {
  /** Giro do buraco na tela, em radianos. */
  roll: number;
  /** Raio externo do disco, em raios do horizonte. */
  outer: number;
  /** Sombra vazada, para mostrar o que está atrás. */
  hollow: boolean;
}

export interface BigHoleFrame {
  t: number;
  inc: number;
  yaw: number;
  flash: number;
}

export interface BigHoleRenderer {
  /** `radius` é o raio do quadrado do buraco em px de CSS; o canvas tem 2×radius de largura. */
  resize(radius: number, dpr: number): void;
  draw(frame: BigHoleFrame): void;
  setColors(colors: BigHoleColors): void;
  dispose(): void;
}

/** Altura do canvas dividida pela largura. */
export const BIG_HOLE_ASPECT = 0.64;


const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
/* Raios de luz curvados em volta do buraco. 1 unidade = raio do horizonte; a curvatura perde força longe do centro, para o disco
   ficar reto e largo; com isso a sombra aparente tem 2,4 (calculado).
   O gás vem de uma textura pronta (ângulo x raio), então o detalhe não custa quase nada por quadro. */
const FRAGMENT = `precision highp float;
uniform vec2 c;uniform float s,t,inc,yaw,flash,roll,R0,R1,asp,hollow;uniform vec3 col,hot;uniform sampler2D gas;
const float BC=2.4,E=8.,D=36.;
float flow(float g,float w){
  float om=1.9*pow(w/3.,-1.5),T=9.,q=0.;
  for(int k=0;k<2;k++){ float x=t/T+float(k)*.5,f=fract(x); float a=(g+t*.32+(f-.5)*T*(om-.32))/6.28318+w*.07+floor(x)*.37;
    q+=texture2D(gas,vec2(a,(w-2.)/5.+float(k)*.43)).r*(1.-abs(2.*f-1.)); }
  return q;
}
void main(){
  vec2 u=(gl_FragCoord.xy-c)/s; float e=length(u),ey=abs(u.y)/asp; if(e>1.||ey>1.){gl_FragColor=vec4(0.);return;}
  float cr=cos(roll),sr=sin(roll); u=mat2(cr,-sr,sr,cr)*u*E;
  vec3 ro=vec3(sin(yaw)*cos(inc),sin(inc),cos(yaw)*cos(inc))*D;
  vec3 f=-ro/D,r=normalize(cross(f,vec3(0.,1.,0.))),up=cross(r,f);
  vec3 v=normalize(f*D+r*u.x+up*u.y),p=ro+v*(D-R1-1.); vec3 h=cross(p,v); float h2=dot(h,h),b=sqrt(h2),px=E/s;
  float cap=1.-smoothstep(BC-px*.9,BC+px*.9,b);
  vec3 L=vec3(0.); float a=0.,nc=0.,mist=0.;
  float j=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453); p+=v*j*.12;
  for(int i=0;i<56;i++){
    float d=length(p); if(d<1.1||(b<BC&&d<1.7))break; if(d>R1+.6&&dot(p,v)>0.)break;
    if(a>.985)break; float dt=clamp((d-1.)*.17,.05,.85); vec3 q=p; float k4=d*d/20.25; v+=-1.5*h2*p/(d*d*d*d*d*(1.+k4*k4))*dt; p+=v*dt;
    float ay=abs(p.y); if(ay<1.4){ float wq=length(p.xz),q1=1.-ay/1.4; mist+=(1.-a)*dt*q1*q1*q1*smoothstep(R0-.5,R0+.4,wq)/(1.+(wq-R0)*(wq-R0)*.9); }
    if(q.y*p.y<0.&&nc<3.){ nc+=1.;
      vec3 x=mix(q,p,q.y/(q.y-p.y)); float w=length(x.xz);
      if(w>R0&&w<R1){
        float g=atan(x.z,x.x),z=(w-R0)/(R1-R0),n=flow(g,w);
        float body=smoothstep(0.,.1,z)*pow(1.-z,.85);
        float den=clamp(body*(.3+1.15*n)-(1.-n)*z*.5,0.,1.);
        float dop=pow(clamp(1.+.42*dot(normalize(vec3(-x.z,0.,x.x)),-normalize(v)),.25,2.),2.4);
        float I=den*(.22+1.5*n*n)*pow(R0/w,1.9)*dop*(1.5+flash*1.5);
        float ga=mod(g+t*.62,6.28318),kn=exp(-pow((w-R0-.75)*3.2,2.))*exp(-ga*1.3)*smoothstep(0.,.5,ga)*1.5; I+=kn*.9*dop;
        float im=nc>1.?.5*smoothstep(0.,.09,b-BC):1.; I*=im; float A=clamp(den*1.15+kn*.5,0.,1.)*im; vec3 k=mix(col,hot,smoothstep(.35,1.5,I));
        L+=(1.-a)*k*I; a+=(1.-a)*A;
      }
    }
  }
  float o=max(0.,b-BC),side=.62+.38*clamp(-u.x/BC,-1.,1.);
  float ring=(exp(-o*22.)*1.25+exp(-o*5.)*.2)*side*(1.+flash)*(1.-cap);
  float glow=(mist*.085+exp(-o*1.15)*.07*(1.-cap))*(1.+flash*1.4)*(1.-cap*.55);
  L+=(1.-a)*mix(col,hot,.65)*ring+col*glow; 
  a=a+(1.-a)*clamp(cap*mix(1.,smoothstep(.5,1.02,b/BC)*.94,hollow)+ring+glow,0.,1.);
  L=1.-exp(-L*1.35);
  float ed=(1.-smoothstep(.76,1.,e))*(1.-smoothstep(.72,1.,ey)); gl_FragColor=vec4(L+(j-.5)*.008*a,a)*ed;
}`;

const GAS_WIDTH = 1024;
const GAS_HEIGHT = 256;
/** Camadas do ruído: fios ao redor, fios no raio e peso. */
const OCTAVES = [
  [3, 5, 0.34],
  [5, 11, 0.3],
  [9, 23, 0.22],
  [17, 47, 0.13],
  [31, 83, 0.07],
];
const smooth = (v: number) => v * v * (3 - 2 * v);

let gas: Uint8Array | null = null;

/** Fios de gás: ruído em camadas, esticado no sentido do giro e contínuo na volta. Feito uma vez. */
function bakeGas() {
  if (gas) return gas;
  const out = new Float32Array(GAS_WIDTH * GAS_HEIGHT);
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [na, nr, amp] of OCTAVES) {
    const grid = Float32Array.from({ length: na * nr }, rand);
    for (let y = 0; y < GAS_HEIGHT; y++) {
      const fy = (y / GAS_HEIGHT) * nr;
      const y0 = Math.floor(fy);
      const ty = smooth(fy - y0);
      const top = (y0 % nr) * na;
      const bottom = ((y0 + 1) % nr) * na;
      for (let x = 0; x < GAS_WIDTH; x++) {
        const fx = (x / GAS_WIDTH) * na;
        const x0 = Math.floor(fx);
        const tx = smooth(fx - x0);
        const left = x0 % na;
        const right = (x0 + 1) % na;
        const p = grid[top + left] + (grid[top + right] - grid[top + left]) * tx;
        const q = grid[bottom + left] + (grid[bottom + right] - grid[bottom + left]) * tx;
        out[y * GAS_WIDTH + x] += (p + (q - p) * ty) * amp;
      }
    }
  }
  let lo = 9;
  let hi = -9;
  for (const v of out) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  gas = Uint8Array.from(out, (v) => {
    const n = Math.max(0, Math.min(1, ((v - lo) / (hi - lo) - 0.14) / 0.74));
    return 255 * smooth(n);
  });
  return gas;
}

const UNIFORMS = [
  "c", "s", "t", "inc", "yaw", "flash", "roll", "R0", "R1", "asp", "hollow", "col", "hot", "gas",
] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/** Programa, triângulo e textura; precisa ser refeito quando o contexto volta. */
function setup(gl: WebGLRenderingContext, shape: BigHoleShape): Uniforms | null {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "p");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (!gl.isContextLost()) console.error(gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Uniforms;

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(
    gl.TEXTURE_2D, 0, gl.LUMINANCE, GAS_WIDTH, GAS_HEIGHT, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bakeGas(),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  gl.uniform1i(uniforms.gas, 0);
  gl.uniform1f(uniforms.asp, BIG_HOLE_ASPECT);
  gl.uniform1f(uniforms.hollow, shape.hollow ? 1 : 0);
  gl.uniform1f(uniforms.roll, shape.roll);
  gl.uniform1f(uniforms.R0, 2.95);
  gl.uniform1f(uniforms.R1, shape.outer);
  return uniforms;
}

/** Devolve `null` quando não há WebGL. */
export function createBigHoleRenderer(
  canvas: HTMLCanvasElement,
  colors: BigHoleColors,
  shape: BigHoleShape,
  onRestore?: () => void,
): BigHoleRenderer | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  let uniforms = setup(gl, shape);
  if (!uniforms) return null;
  let current = colors;
  let size = { radius: 0, dpr: 1 };

  const paintColors = () => {
    if (!uniforms) return;
    gl.uniform3fv(uniforms.col, current.col);
    gl.uniform3fv(uniforms.hot, current.hot);
  };
  const paintSize = () => {
    if (!uniforms) return;
    const radius = size.radius * size.dpr;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.c, radius, radius * BIG_HOLE_ASPECT);
    gl.uniform1f(uniforms.s, radius);
  };
  paintColors();

  const lost = (event: Event) => {
    event.preventDefault();
    uniforms = null;
  };
  const restored = () => {
    uniforms = setup(gl, shape);
    paintColors();
    paintSize();
    onRestore?.();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);

  return {
    resize(radius, dpr) {
      size = { radius, dpr };
      canvas.width = radius * 2 * dpr;
      canvas.height = radius * 2 * BIG_HOLE_ASPECT * dpr;
      paintSize();
    },
    draw({ t, inc, yaw, flash }) {
      if (!uniforms) return;
      gl.uniform1f(uniforms.t, t);
      gl.uniform1f(uniforms.inc, inc);
      gl.uniform1f(uniforms.yaw, yaw);
      gl.uniform1f(uniforms.flash, flash);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    setColors(next) {
      current = next;
      paintColors();
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      uniforms = null;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
