/** Buracos negros em WebGL: um só canvas, com a luz curvada de verdade em volta de cada um. */

/** Cor com canais de 0 a 1. */
export type Rgb = [number, number, number];

export interface HoleColors {
  col: Rgb;
  hot: Rgb;
}

/** `x`, `y` e `r` em px de CSS, a partir do canto de cima do canvas. */
export interface Hole {
  x: number;
  y: number;
  r: number;
  t: number;
  on: number;
  inc: number;
  yaw: number;
  flash: number;
}

export interface HoleRenderer {
  resize(width: number, height: number, dpr: number): void;
  draw(holes: Hole[]): void;
  setColors(colors: HoleColors): void;
  dispose(): void;
}

/** Converte qualquer cor de CSS em canais de 0 a 1; sem canvas 2D devolve branco. */
export function cssRgb(color: string): Rgb {
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!g) return [1, 1, 1];
  g.fillStyle = color.trim();
  g.fillRect(0, 0, 1, 1);
  const data = g.getImageData(0, 0, 1, 1).data;
  return [data[0] / 255, data[1] / 255, data[2] / 255];
}

const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
const FRAGMENT = `precision highp float;
uniform vec2 c;uniform float s,t,on,inc,yaw,flash;uniform vec3 col,hot;
void main(){
  vec2 u=(gl_FragCoord.xy-c)/s; float e=length(u); if(e>1.){gl_FragColor=vec4(0.);return;}
  float cr=cos(-.33),sr=sin(-.33); u=mat2(cr,-sr,sr,cr)*u;
  vec3 ro=vec3(sin(yaw)*cos(inc),sin(inc),cos(yaw)*cos(inc))*15.;
  vec3 f=normalize(-ro),r=normalize(cross(f,vec3(0.,1.,0.))),up=cross(r,f);
  vec3 v=normalize(f+(r*u.x+up*u.y)*.56),p=ro; vec3 h=cross(p,v); float h2=dot(h,h);
  vec3 L=vec3(0.); float a=0.,near=99.,nc=0.;
  for(int i=0;i<72;i++){
    float d=length(p); near=min(near,d); if(d<1.5&&dot(p,v)<0.){a=1.;break;} if(d>16.&&dot(p,v)>0.)break;
    float dt=clamp(d*.13,.07,1.3); vec3 q=p; v+=-1.5*h2*p/(d*d*d*d*d)*dt; p+=v*dt;
    if(q.y*p.y<0.&&nc<2.){ nc+=1.;
      vec3 x=mix(q,p,q.y/(q.y-p.y)); float w=length(x.xz);
      if(w>2.5&&w<7.6){
        float g=atan(x.z,x.x);
        float n=.62+.2*sin(g*2.+w*2.1-t*1.9)+.16*sin(g*5.-w*3.3-t*3.1)+.14*sin(w*9.+sin(g*3.-t*1.2)*1.3);
        float m=smoothstep(2.5,3.1,w)*(1.-smoothstep(4.2,7.6,w));
        float dop=pow(clamp(1.+.4*dot(normalize(vec3(-x.z,0.,x.x)),-normalize(v)),.2,2.),1.7);
        if(nc>1.)m*=.5*smoothstep(1.6,2.1,near); float I=clamp(n*m*dop*(1.25+flash*1.4)*pow(3.4/w,1.1),0.,1.6);
        vec3 k=mix(col,hot,clamp(I*.9,0.,1.)); float A=clamp(I*1.15,0.,1.);
        L+=(1.-a)*k*A; a+=(1.-a)*A;
      }
    }
  }
  if(length(p)<3.)a=1.;
  float halo=exp(-abs(near-1.62)*4.5)*.62*(1.+flash)+exp(-abs(near-1.7)*2.2)*.22+exp(-near*.55)*.35*flash; halo*=1.-step(1.,a);
  L+=(1.-a)*mix(col,hot,.5)*halo; a+=(1.-a)*halo;
  float dim=mix(.82,1.,on),E=1.-smoothstep(.86,1.,e); gl_FragColor=vec4(L*dim,a)*E;
}`;

const UNIFORMS = ["c", "s", "t", "on", "inc", "yaw", "flash", "col", "hot"] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

function setup(gl: WebGLRenderingContext): Uniforms | null {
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
  // Cor já multiplicada: um buraco na frente não recorta o de trás.
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Uniforms;
}

/** Devolve `null` quando não há WebGL. */
export function createHoleRenderer(
  canvas: HTMLCanvasElement,
  colors: HoleColors,
  onRestore?: () => void,
): HoleRenderer | null {
  const gl = canvas.getContext("webgl", {
    premultipliedAlpha: true,
    alpha: true,
    antialias: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  let uniforms = setup(gl);
  if (!uniforms) return null;
  let current = colors;
  let ratio = 1;
  const paintColors = () => {
    if (!uniforms) return;
    gl.uniform3fv(uniforms.col, current.col);
    gl.uniform3fv(uniforms.hot, current.hot);
  };
  paintColors();

  const lost = (event: Event) => {
    event.preventDefault();
    uniforms = null;
  };
  const restored = () => {
    uniforms = setup(gl);
    paintColors();
    onRestore?.();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);

  return {
    resize(width, height, dpr) {
      ratio = dpr;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    },
    draw(holes) {
      if (!uniforms) return;
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, canvas.width, canvas.height);
      for (const hole of holes) {
        const r = hole.r * ratio;
        const x = hole.x * ratio;
        const y = canvas.height - hole.y * ratio;
        if (r < 2) continue;
        gl.scissor(Math.floor(x - r), Math.floor(y - r), Math.ceil(r * 2) + 1, Math.ceil(r * 2) + 1);
        gl.uniform2f(uniforms.c, x, y);
        gl.uniform1f(uniforms.s, r);
        gl.uniform1f(uniforms.t, hole.t);
        gl.uniform1f(uniforms.on, hole.on);
        gl.uniform1f(uniforms.inc, hole.inc);
        gl.uniform1f(uniforms.yaw, hole.yaw);
        gl.uniform1f(uniforms.flash, hole.flash);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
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
