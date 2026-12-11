// A cross-section standing in the terrain: its drawing as a vertical sheet along the section's
// line, from the plate's top row down to where the drawing ends. The sheet is drawn over the
// terrain rather than hidden by it, so the part below ground shows as if the land in front had
// been cut away. The paper's white is left out: only the drawing stands there.
import * as maplibregl from 'maplibre-gl';

const LAYER_ID = 'section-curtain';

export interface CurtainPoint {
  at: [number, number];
  /** Position across the picture, 0 (left edge) to 1. */
  u: number;
}

interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

const vertexShader = (prelude: string, define: string) => `#version 300 es
${define}
${prelude}
in vec2 a_merc;
in float a_alt;
in vec2 a_uv;
out vec2 v_uv;
uniform float u_meterUnit;
uniform float u_exaggeration;
void main() {
  v_uv = a_uv;
  float altM = a_alt * u_exaggeration;
  #ifdef GLOBE
    vec3 spherePos = projectToSphere(a_merc, a_merc);
    vec4 globePos = u_projection_matrix * vec4(spherePos * (1.0 + altM / 6371008.0), 1.0);
    vec4 mercPos = u_projection_fallback_matrix * vec4(a_merc, altM * u_meterUnit, 1.0);
    gl_Position = mix(mercPos, globePos, u_projection_transition);
  #else
    gl_Position = u_projection_matrix * vec4(a_merc, altM * u_meterUnit, 1.0);
  #endif
}
`;

const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_picture;
uniform float u_opacity;
void main() {
  vec3 colour = texture(u_picture, v_uv).rgb;
  // How far from paper white: blank paper is see-through, pale fills keep most of their strength.
  float ink = 1.0 - min(colour.r, min(colour.g, colour.b));
  float alpha = smoothstep(0.015, 0.07, ink) * u_opacity;
  fragColor = vec4(colour * alpha, alpha);
}
`;

export class SectionCurtain {
  private picture: HTMLCanvasElement | null = null;
  private mesh: Float32Array | null = null;
  private meshDirty = false;
  private textureDirty = false;
  private topHeight = 0;
  private bottomHeight = 0;
  private centre: [number, number] = [0, 0];
  private vao: WebGLVertexArrayObject | null = null;
  private buffer: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;
  private programs = new Map<string, Program>();
  private count = 0;
  opacity = 0.95;

  constructor(private map: maplibregl.Map) {}

  /**
   * Stands a picture up along a line. `topHeight` and `bottomHeight` are the heights in metres
   * of the picture's top and bottom rows.
   */
  show(picture: HTMLCanvasElement, line: CurtainPoint[], topHeight: number, bottomHeight: number): void {
    this.picture = picture;
    this.textureDirty = true;
    this.setLine(line, topHeight, bottomHeight);
    if (!this.map.getLayer(LAYER_ID)) this.map.addLayer(this.layer());
    this.map.triggerRepaint();
  }

  /** Updates the curtain's path and optional heights without re-uploading the texture. */
  setLine(line: CurtainPoint[], topHeight = this.topHeight, bottomHeight = this.bottomHeight): void {
    this.topHeight = topHeight;
    this.bottomHeight = bottomHeight;
    const data: number[] = [];
    for (const point of line) {
      const merc = maplibregl.MercatorCoordinate.fromLngLat(point.at, 0);
      data.push(merc.x, merc.y, topHeight, point.u, 0, merc.x, merc.y, bottomHeight, point.u, 1);
    }
    this.mesh = new Float32Array(data);
    this.count = line.length * 2;
    this.centre = line[Math.floor(line.length / 2)].at;
    this.meshDirty = true;
    this.map.triggerRepaint();
  }

  hide(): void {
    this.picture = null;
    this.mesh = null;
    if (this.map.getLayer(LAYER_ID)) this.map.removeLayer(LAYER_ID);
    this.map.triggerRepaint();
  }

  get shown(): boolean {
    return this.mesh !== null;
  }

  private program(gl: WebGL2RenderingContext, shaderData: { variantName: string; vertexShaderPrelude: string; define: string }): Program | null {
    const hit = this.programs.get(shaderData.variantName);
    if (hit) return hit;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
      console.warn('[section] shader error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    };
    const vs = compile(gl.VERTEX_SHADER, vertexShader(shaderData.vertexShaderPrelude, shaderData.define));
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return null;
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    for (const [index, name] of ['a_merc', 'a_alt', 'a_uv'].entries()) gl.bindAttribLocation(program, index, name);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('[section] link error:', gl.getProgramInfoLog(program));
      return null;
    }
    const uniforms: Program['uniforms'] = {};
    for (const name of ['u_projection_matrix', 'u_projection_fallback_matrix', 'u_projection_tile_mercator_coords', 'u_projection_clipping_plane', 'u_projection_transition', 'u_meterUnit', 'u_exaggeration', 'u_picture', 'u_opacity']) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    const made = { program, uniforms };
    this.programs.set(shaderData.variantName, made);
    return made;
  }

  private layer(): maplibregl.CustomLayerInterface {
    return {
      id: LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      onAdd: (_map, context) => {
        const gl = context as WebGL2RenderingContext;
        this.vao = gl.createVertexArray();
        this.buffer = gl.createBuffer();
        this.texture = gl.createTexture();
        this.meshDirty = true;
        this.textureDirty = true;
      },
      onRemove: (_map, context) => {
        const gl = context as WebGL2RenderingContext;
        for (const made of this.programs.values()) gl.deleteProgram(made.program);
        this.programs.clear();
        gl.deleteVertexArray(this.vao);
        gl.deleteBuffer(this.buffer);
        gl.deleteTexture(this.texture);
        this.vao = this.buffer = this.texture = null;
      },
      render: (context, options) => {
        const gl = context as WebGL2RenderingContext;
        if (!this.mesh || !this.picture || !this.vao) return;
        const made = this.program(gl, options.shaderData);
        if (!made) return;
        const previous = {
          vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
          depth: gl.isEnabled(gl.DEPTH_TEST),
          blend: gl.isEnabled(gl.BLEND),
          cull: gl.isEnabled(gl.CULL_FACE),
          texture: gl.getParameter(gl.ACTIVE_TEXTURE),
          flip: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
          premultiply: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
        };
        gl.bindVertexArray(this.vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        if (this.meshDirty) {
          this.meshDirty = false;
          gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
          gl.bufferData(gl.ARRAY_BUFFER, this.mesh, gl.STATIC_DRAW);
          const stride = 5 * 4;
          gl.enableVertexAttribArray(0);
          gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
          gl.enableVertexAttribArray(1);
          gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 8);
          gl.enableVertexAttribArray(2);
          gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 12);
        }
        if (this.textureDirty) {
          this.textureDirty = false;
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.picture);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, previous.flip);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, previous.premultiply);
        }
        // Not tested against the terrain: the sheet shows through the land in front of it.
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(made.program);
        const u = made.uniforms;
        const projection = options.defaultProjectionData;
        gl.uniformMatrix4fv(u.u_projection_matrix, false, projection.mainMatrix as Float32List);
        if (u.u_projection_fallback_matrix) gl.uniformMatrix4fv(u.u_projection_fallback_matrix, false, projection.fallbackMatrix as Float32List);
        if (u.u_projection_tile_mercator_coords) gl.uniform4fv(u.u_projection_tile_mercator_coords, projection.tileMercatorCoords);
        if (u.u_projection_clipping_plane) gl.uniform4fv(u.u_projection_clipping_plane, projection.clippingPlane);
        if (u.u_projection_transition) gl.uniform1f(u.u_projection_transition, projection.projectionTransition);
        gl.uniform1f(u.u_meterUnit, maplibregl.MercatorCoordinate.fromLngLat(this.centre, 0).meterInMercatorCoordinateUnits());
        gl.uniform1f(u.u_exaggeration, this.map.getTerrain()?.exaggeration ?? 1);
        gl.uniform1i(u.u_picture, 0);
        gl.uniform1f(u.u_opacity, this.opacity);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.count);

        gl.bindVertexArray(previous.vao);
        gl.activeTexture(previous.texture);
        if (previous.depth) gl.enable(gl.DEPTH_TEST);
        if (previous.cull) gl.enable(gl.CULL_FACE);
        if (!previous.blend) gl.disable(gl.BLEND);
      },
    };
  }
}
