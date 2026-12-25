// iS1 ECAD Editor: every drawing area is painted, not only the first one (CHANGES-IS1-ECAD.md 74). Copied to
// web/standalone/src/lib/is1-gl-share.ts by scripts/is1-ecad/rebrand.py; started from main.tsx, before KiCad.
//
// Each drawing area of KiCad (a <canvas class="gl-canvas">) has a WebGL context of its own, and an object made in one can't be used in another. KiCad's
// WebGL drawing code makes two things once and uses them everywhere: the rectangle that copies the finished picture to the screen
// (common/gal/webgl/fullscreen_quad.cpp: a vertex array) and the bitmap font's texture (webgl_gal.cpp, g_fontTexture). The browser refused both in
// every further context: the Symbol Editor and the previews in dialogs were black.
// Here a context that is given another one's object gets a copy of its own, made once, from what the owner has. Both never change after they were
// made. That goes for every context: on a board the first one is the Design Blocks preview's, and the main drawing comes later. What was read is
// kept, for the window that made the original can be closed. If it is closed before anybody asked, it is read at that moment: with Preferences ›
// Fallback Graphics switched on and off again the main drawing itself is closed and made anew, and it stayed black (94). The engine should make both per context: then this does nothing any more.

type GL = WebGL2RenderingContext;
interface Size { width: number; height: number }

/** The contexts of the drawing areas, in the order they were made. */
const contexts: GL[] = [];
/** How large a texture is: WebGL doesn't tell. Noted where it is filled. */
const sizes = new WeakMap<WebGLTexture, Size>();

interface Attr { i: number; size: number; type: number; normalized: boolean; stride: number; offset: number; buffer: WebGLBuffer }
interface VaoData { attrs: Attr[]; data: Map<WebGLBuffer, Uint8Array> }
interface TextureData extends Size { pixels: Uint8Array; how: (readonly [number, number])[] }
const vaoData = new WeakMap<WebGLVertexArrayObject, VaoData>();
const textureData = new WeakMap<WebGLTexture, TextureData>();

/** More than this is no rectangle of two triangles: a drawing's own buffers can have hundreds of MB. */
const SMALL = 64 * 1024;

const ownerOf = (gl: GL, is: (g: GL) => boolean) => contexts.find((g) => g !== gl && !g.isContextLost() && is(g));

/** A vertex array of `from` with its buffers; null: it can't be copied, or a buffer is larger than `most`. */
function readVertexArray(from: GL, vao: WebGLVertexArrayObject, most = Infinity): VaoData | null {
  const attrs: Attr[] = [], data = new Map<WebGLBuffer, Uint8Array>();
  const vaoBefore = from.getParameter(from.VERTEX_ARRAY_BINDING), copyBefore = from.getParameter(from.COPY_READ_BUFFER_BINDING);
  from.bindVertexArray(vao);
  let no = !!from.getParameter(from.ELEMENT_ARRAY_BUFFER_BINDING);
  for (let i = 0, n = from.getParameter(from.MAX_VERTEX_ATTRIBS) as number; i < n && !no; i++) {
    const get = (what: number) => from.getVertexAttrib(i, what);
    const buffer = get(from.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    if (!get(from.VERTEX_ATTRIB_ARRAY_ENABLED) || !buffer) continue;
    attrs.push({ i, size: get(from.VERTEX_ATTRIB_ARRAY_SIZE), type: get(from.VERTEX_ATTRIB_ARRAY_TYPE), normalized: get(from.VERTEX_ATTRIB_ARRAY_NORMALIZED), stride: get(from.VERTEX_ATTRIB_ARRAY_STRIDE), offset: from.getVertexAttribOffset(i, from.VERTEX_ATTRIB_ARRAY_POINTER), buffer });
    if (data.has(buffer)) continue;
    from.bindBuffer(from.COPY_READ_BUFFER, buffer);
    const size = from.getBufferParameter(from.COPY_READ_BUFFER, from.BUFFER_SIZE) as number;
    if ((no = size > most)) break;
    const bytes = new Uint8Array(size);
    from.getBufferSubData(from.COPY_READ_BUFFER, 0, bytes);
    data.set(buffer, bytes);
  }
  from.bindBuffer(from.COPY_READ_BUFFER, copyBefore);
  from.bindVertexArray(vaoBefore);
  return no || !attrs.length ? null : { attrs, data };
}

function makeVertexArray(gl: GL, { attrs, data }: VaoData): WebGLVertexArrayObject {
  const before = gl.getParameter(gl.VERTEX_ARRAY_BINDING), arrayBefore = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
  const copy = gl.createVertexArray(), buffers = new Map<WebGLBuffer, WebGLBuffer | null>();
  gl.bindVertexArray(copy);
  for (const [b, bytes] of data) {
    const mine = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mine);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
    buffers.set(b, mine);
  }
  for (const a of attrs) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.get(a.buffer)!);
    gl.vertexAttribPointer(a.i, a.size, a.type, a.normalized, a.stride, a.offset);
    gl.enableVertexAttribArray(a.i);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, arrayBefore);
  gl.bindVertexArray(before);
  return copy;
}

/** A colour texture of `from`; null: it can't be read. */
function readTexture(from: GL, texture: WebGLTexture, { width, height }: Size): TextureData | null {
  const fbBefore = from.getParameter(from.READ_FRAMEBUFFER_BINDING), texBefore = from.getParameter(from.TEXTURE_BINDING_2D);
  const fb = from.createFramebuffer(), pixels = new Uint8Array(width * height * 4);
  from.bindFramebuffer(from.READ_FRAMEBUFFER, fb);
  from.framebufferTexture2D(from.READ_FRAMEBUFFER, from.COLOR_ATTACHMENT0, from.TEXTURE_2D, texture, 0);
  const readable = from.checkFramebufferStatus(from.READ_FRAMEBUFFER) === from.FRAMEBUFFER_COMPLETE;
  if (readable) from.readPixels(0, 0, width, height, from.RGBA, from.UNSIGNED_BYTE, pixels);
  from.bindFramebuffer(from.READ_FRAMEBUFFER, fbBefore);
  from.deleteFramebuffer(fb);
  from.bindTexture(from.TEXTURE_2D, texture);
  const how = [from.TEXTURE_MIN_FILTER, from.TEXTURE_MAG_FILTER, from.TEXTURE_WRAP_S, from.TEXTURE_WRAP_T].map((p) => [p, from.getTexParameter(from.TEXTURE_2D, p) as number] as const);
  from.bindTexture(from.TEXTURE_2D, texBefore);
  return readable ? { width, height, pixels, how } : null;
}

function makeTexture(gl: GL, { width, height, pixels, how }: TextureData): WebGLTexture {
  const before = gl.getParameter(gl.TEXTURE_BINDING_2D), copy = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, copy);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  for (const [p, v] of how) gl.texParameteri(gl.TEXTURE_2D, p, v);
  gl.bindTexture(gl.TEXTURE_2D, before);
  return copy;
}

/** A drawing area's context: what belongs to another one is replaced by a copy when it is bound. */
export function shareGl(gl: GL): void {
  if (contexts.includes(gl)) return;
  for (let i = contexts.length; i--; ) if (contexts[i]!.isContextLost()) contexts.splice(i, 1);
  contexts.push(gl);

  const fill = gl.texImage2D as (...a: unknown[]) => void;
  gl.texImage2D = function (this: GL, ...a: unknown[]) {
    fill.apply(gl, a);
    // (target, level, format, width, height, border, …): the form KiCad's code uses.
    const texture = a[0] === gl.TEXTURE_2D && a[1] === 0 && a.length >= 9 ? (gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null) : null;
    if (!texture) return;
    sizes.set(texture, { width: a[3] as number, height: a[4] as number });
    if (a[8]) filled.add(texture); // not the pictures it draws into
  } as GL["texImage2D"];

  // What this context has made and not deleted. KiCad deletes a drawing's own things when it closes it; what is left then is what it uses elsewhere, too.
  const arrays = new Set<WebGLVertexArrayObject>(), filled = new Set<WebGLTexture>();
  const dropVao = gl.deleteVertexArray.bind(gl), dropTexture = gl.deleteTexture.bind(gl), extension = gl.getExtension.bind(gl) as (name: string) => unknown;
  gl.deleteVertexArray = (o) => (o && arrays.delete(o), dropVao(o));
  gl.deleteTexture = (o) => (o && filled.delete(o), dropTexture(o));
  // The wx port asks for this right before it gives a closed drawing area's context back (wx.js, destroyGLCanvas).
  gl.getExtension = ((name: string) => {
    if (name === "WEBGL_lose_context" && !gl.isContextLost()) {
      for (const o of arrays) {
        const d = vaoData.has(o) ? null : readVertexArray(gl, o, SMALL);
        if (d) vaoData.set(o, d);
      }
      for (const o of filled) {
        const d = textureData.has(o) ? null : readTexture(gl, o, sizes.get(o)!);
        if (d) textureData.set(o, d);
      }
    }
    return extension(name);
  }) as GL["getExtension"];

  const replacing = <T extends object, D>(make: () => T | null, bind: (o: T | null) => void, kept: WeakMap<T, D>, read: (o: T) => D | null, copy: (d: D) => T) => {
    const own = new WeakSet<T>(), copies = new WeakMap<T, T>();
    return {
      make: () => {
        const o = make();
        if (o) own.add(o);
        return o;
      },
      bind: (o: T | null) => {
        if (!o || own.has(o)) return bind(o);
        if (!copies.has(o)) {
          const data = kept.get(o) ?? read(o);
          if (!data) return bind(o); // it can't be copied: the browser refuses it, as before
          kept.set(o, data);
          copies.set(o, copy(data));
        }
        bind(copies.get(o)!);
      },
    };
  };
  const bindVao = gl.bindVertexArray.bind(gl), bindTexture = gl.bindTexture.bind(gl);
  const vaos = replacing<WebGLVertexArrayObject, VaoData>(gl.createVertexArray.bind(gl), bindVao, vaoData, (o) => {
    const from = ownerOf(gl, (g) => g.isVertexArray(o));
    return from ? readVertexArray(from, o) : null;
  }, (d) => makeVertexArray(gl, d));
  const textures = replacing<WebGLTexture, TextureData>(gl.createTexture.bind(gl), (o) => bindTexture(gl.TEXTURE_2D, o), textureData, (o) => {
    const from = ownerOf(gl, (g) => g.isTexture(o)), size = sizes.get(o);
    return from && size ? readTexture(from, o, size) : null;
  }, (d) => makeTexture(gl, d));
  gl.createVertexArray = (() => {
    const o = vaos.make();
    if (o) arrays.add(o);
    return o;
  }) as GL["createVertexArray"];
  gl.bindVertexArray = vaos.bind;
  gl.createTexture = textures.make as GL["createTexture"];
  gl.bindTexture = (target, o) => (target === gl.TEXTURE_2D ? textures.bind(o) : bindTexture(target, o));
}

/** Every drawing area's context from now on. */
export function initGlShare(): void {
  const native = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
    const got = (native as (...a: unknown[]) => RenderingContext | null).apply(this, a);
    if (this.classList.contains("gl-canvas") && typeof WebGL2RenderingContext !== "undefined" && got instanceof WebGL2RenderingContext) shareGl(got);
    return got;
  } as typeof native;
}
