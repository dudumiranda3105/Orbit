/**
 * Buraco negro visto de cima: o gás desce em espiral até a sombra.
 */
import type { Rgb } from "./blackHoleGl";

export interface VortexColors {
  col: Rgb;
  hot: Rgb;
}

export interface VortexFrame {
  t: number;
  flash: number;
  /** Mouse de -0,5 a 0,5, com y para baixo. */
  mx: number;
  my: number;
}

export interface VortexRenderer {
  /** `size` é o lado do canvas em px de CSS. */
  resize(size: number, dpr: number): void;
  draw(frame: VortexFrame): void;
  setColors(colors: VortexColors): void;
  dispose(): void;
}

/** Largura do canvas dividida pelo diâmetro da sombra. */
export const VORTEX_EXT = 2.35;

/** Período do ruído no eixo do tempo e a volta correspondente de `tw`. */
export const VORTEX_Z = { period: 256, wrap: 2560 };
/** Menor volta de `t` em que o giro (0,32) e o anel (0,5) fecham juntos. */
const T_WRAP = 100 * Math.PI;

/**
 * O tempo dobrado para caber na precisão do shader sem salto visível: `t` move o giro e o anel,
 * `tw` move o ruído.
 */
export const vortexPhase = (t: number) => ({
  t: t % T_WRAP,
  tw: (t * 0.42) % VORTEX_Z.wrap,
});

const VERTEX = "attribute vec2 a;varying vec2 v;void main(){v=a;gl_Position=vec4(a,0.,1.);}";
const FRAGMENT = `precision highp float;varying vec2 v;uniform float t,tw,flash;uniform vec2 m;uniform vec3 col,hot;
float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);vec3 j=vec3(i.xy,mod(i.z+1.,${VORTEX_Z.period}.));i.z=mod(i.z,${VORTEX_Z.period}.);
 return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(j),h(j+vec3(1,0,0)),f.x),mix(h(j+vec3(0,1,0)),h(j+vec3(1,1,0)),f.x),f.y),f.z);}
void main(){vec2 p=v*${VORTEX_EXT.toFixed(2)};p+=m*.16*smoothstep(1.,2.4,length(p));
 float r=length(p),a=atan(p.y,p.x),l=log(max(r,.2));
 float u=a+2.5*l+t*.32;vec2 c=vec2(cos(u),sin(u));float w=l*1.7+tw;
 float big=n(vec3(c*1.6,w));float fil=n(vec3(c*7.,w*.9+3.));float fine=n(vec3(c*21.,w*1.3+9.));
 float arm=.5+.5*cos(2.*u+big*3.);
 float g=pow(fil*.62+fine*.38,2.1)*1.9*mix(.22,1.25,arm*arm)+.22*big*big;
 float rad=exp(-(r-1.)*1.55)*1.75*smoothstep(${(VORTEX_EXT - 0.12).toFixed(2)},1.35,r);
 float out_=smoothstep(.985,1.03,r);
 float gas=g*rad*out_*(1.+flash*1.3);
 float ring=exp(-pow((r-1.035)/.016,2.))*(.62+.38*sin(a-t*.5))+exp(-abs(r-1.06)*16.)*.34*out_;
 float i=gas+ring*(1.+flash);float k=1.-exp(-i*1.55);
 vec3 cc=mix(col,hot,smoothstep(.45,1.15,i));
 float s=1.-smoothstep(.985,1.015,r);
 gl_FragColor=vec4(cc*k*(1.-s),max(s,k));
}`;

const UNIFORMS = ["t", "tw", "flash", "m", "col", "hot"] as const;
type Uniforms = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

/** Programa e triângulo; precisa ser refeito quando o contexto volta. */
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
  gl.bindAttribLocation(program, 0, "a");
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
  return Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Uniforms;
}

/** Devolve `null` quando não há WebGL. */
export function createVortexRenderer(
  canvas: HTMLCanvasElement,
  colors: VortexColors,
  onRestore?: () => void,
): VortexRenderer | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  let uniforms = setup(gl);
  if (!uniforms) return null;
  let current = colors;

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
    gl.viewport(0, 0, canvas.width, canvas.height);
    onRestore?.();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);

  return {
    resize(size, dpr) {
      canvas.width = canvas.height = Math.round(size * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    draw({ t, flash, mx, my }) {
      if (!uniforms) return;
      const phase = vortexPhase(t);
      gl.uniform1f(uniforms.t, phase.t);
      gl.uniform1f(uniforms.tw, phase.tw);
      gl.uniform1f(uniforms.flash, flash);
      gl.uniform2f(uniforms.m, mx, -my);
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
