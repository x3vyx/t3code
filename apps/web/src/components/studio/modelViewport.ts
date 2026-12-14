import { observeResize } from "~/lib/observeResize";
import { vertexStride } from "./glbParser";

const vertexSource = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 color;
uniform vec2 orbit;
uniform vec2 scale;
out vec4 tint;
out vec3 bary;
void main(){
 vec2 c=cos(orbit),s=sin(orbit);
 mat3 rotate=mat3(1,0,0,0,c.y,s.y,0,-s.y,c.y)*mat3(c.x,0,-s.x,0,1,0,s.x,0,c.x);
 vec3 p=rotate*position;
 gl_Position=vec4(p.xy*scale,-p.z*0.8,1.0);
 vec3 n=normalize(rotate*normal);
 float light=0.27+0.73*abs(dot(n,normalize(vec3(-0.5,0.8,0.6))));
 tint=vec4(pow(max(color.rgb*light,vec3(0)),vec3(1.0/2.2)),color.a);
 bary=vec3(0);
 bary[gl_VertexID%3]=1.0;
}`;
const fragmentSource = `#version 300 es
precision highp float;
in vec4 tint;
in vec3 bary;
uniform bool wire;
out vec4 pixel;
void main(){
 vec3 edge=smoothstep(vec3(0.0),fwidth(bary)*1.25,bary);
 float line=1.0-min(min(edge.x,edge.y),edge.z);
 pixel=wire?vec4(mix(tint.rgb,vec3(0.1),line),tint.a):tint;
}`;

export function attachModelViewport(canvas: HTMLCanvasElement, vertices: Float32Array) {
  const gl = canvas.getContext("webgl2", {
    antialias: true,
    alpha: true,
    premultipliedAlpha: false,
  });
  if (!gl) return null;
  const program = gl.createProgram();
  if (!program) return null;
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) {
      gl.deleteProgram(program);
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  for (const [location, size, offset] of [
    [0, 3, 0],
    [1, 3, 3],
    [2, 4, 6],
  ] as const) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, vertexStride * 4, offset * 4);
  }
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const scale = gl.getUniformLocation(program, "scale"),
    orbit = gl.getUniformLocation(program, "orbit"),
    wire = gl.getUniformLocation(program, "wire");
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    frame = 0;
  function draw() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const dpr = Math.min(3, window.devicePixelRatio);
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const extent = Math.min(width, height) * zoom * 0.92;
      gl!.viewport(0, 0, width, height);
      gl!.clear(gl!.COLOR_BUFFER_BIT | gl!.DEPTH_BUFFER_BIT);
      gl!.uniform2f(scale, extent / width, extent / height);
      gl!.uniform2f(orbit, yaw, pitch);
      gl!.drawArrays(gl!.TRIANGLES, 0, vertices.length / vertexStride);
    });
  }
  const events = new AbortController();
  const { signal } = events;
  canvas.addEventListener("pointerdown", (e) => canvas.setPointerCapture(e.pointerId), { signal });
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (!canvas.hasPointerCapture(e.pointerId)) return;
      yaw += e.movementX * 0.012;
      pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + e.movementY * 0.012));
      draw();
    },
    { signal },
  );
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      zoom = Math.max(0.15, Math.min(12, zoom * Math.exp(-e.deltaY * 0.0015)));
      draw();
    },
    { passive: false, signal },
  );
  const unobserve = observeResize(canvas, draw);
  draw();
  return {
    reset() {
      yaw = 0;
      pitch = 0;
      zoom = 1;
      draw();
    },
    wireframe(active: boolean) {
      gl.uniform1i(wire, Number(active));
      draw();
    },
    dispose() {
      events.abort();
      unobserve();
      cancelAnimationFrame(frame);
      gl.deleteBuffer(buffer);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
