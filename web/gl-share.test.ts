// Unit test of gl-share.ts: a drawing area that is given another one's object draws with a copy of its own. (With real contexts: e2e/ecad-window-moved.e2e.ts.)
//   node --test --import tsx scripts/is1-ecad/web/gl-share.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { shareGl } from "./gl-share.ts";

interface Vao { gl: Fake; attrs: Map<number, any>; indexed: unknown }
/** As much of WebGL2 as gl-share.ts uses; an object of another context is refused, as in the browser. */
class Fake {
  [k: string]: any;
  refused: string[] = [];
  calls: string[] = [];
  vao: Vao | null = null; array: any = null; copyRead: any = null; tex: any = null; fb: any = null;
  constructor() {
    for (const n of ["VERTEX_ARRAY_BINDING", "COPY_READ_BUFFER_BINDING", "ELEMENT_ARRAY_BUFFER_BINDING", "MAX_VERTEX_ATTRIBS", "ARRAY_BUFFER_BINDING", "READ_FRAMEBUFFER_BINDING", "TEXTURE_BINDING_2D", "VERTEX_ATTRIB_ARRAY_BUFFER_BINDING", "VERTEX_ATTRIB_ARRAY_ENABLED", "VERTEX_ATTRIB_ARRAY_SIZE", "VERTEX_ATTRIB_ARRAY_TYPE", "VERTEX_ATTRIB_ARRAY_NORMALIZED", "VERTEX_ATTRIB_ARRAY_STRIDE", "VERTEX_ATTRIB_ARRAY_POINTER", "COPY_READ_BUFFER", "ARRAY_BUFFER", "BUFFER_SIZE", "STATIC_DRAW", "READ_FRAMEBUFFER", "COLOR_ATTACHMENT0", "FRAMEBUFFER_COMPLETE", "RGBA", "RGBA8", "UNSIGNED_BYTE", "TEXTURE_2D", "TEXTURE_3D", "TEXTURE_MIN_FILTER", "TEXTURE_MAG_FILTER", "TEXTURE_WRAP_S", "TEXTURE_WRAP_T"]) this[n] = n;
  }
  mine(o: any, what: string) { if (o && o.gl !== this) this.refused.push(what); return !o || o.gl === this; }
  lost = false;
  isContextLost() { return this.lost; }
  getParameter(p: string) { return { VERTEX_ARRAY_BINDING: this.vao, COPY_READ_BUFFER_BINDING: this.copyRead, ELEMENT_ARRAY_BUFFER_BINDING: this.vao?.indexed ?? null, MAX_VERTEX_ATTRIBS: 4, ARRAY_BUFFER_BINDING: this.array, READ_FRAMEBUFFER_BINDING: this.fb, TEXTURE_BINDING_2D: this.tex }[p]; }
  createVertexArray() { return { gl: this, attrs: new Map(), indexed: null }; }
  isVertexArray(o: any) { return o.gl === this; }
  bindVertexArray(o: any) { this.calls.push("vao"); if (this.mine(o, "vao")) this.vao = o; }
  createBuffer() { return { gl: this, bytes: new Uint8Array() }; }
  bindBuffer(t: string, o: any) { if (this.mine(o, "buffer")) t === "ARRAY_BUFFER" ? (this.array = o) : (this.copyRead = o); }
  bufferData(_: string, b: Uint8Array) { this.array.bytes = b.slice(); }
  getBufferParameter() { return this.copyRead.bytes.length; }
  getBufferSubData(_: string, __: number, out: Uint8Array) { out.set(this.copyRead.bytes); }
  vertexAttribPointer(i: number, ...a: any[]) { this.vao!.attrs.set(i, { a, buffer: this.array }); }
  enableVertexAttribArray(i: number) { this.vao!.attrs.get(i).on = true; }
  getVertexAttrib(i: number, p: string) { const x = this.vao!.attrs.get(i); return x ? { VERTEX_ATTRIB_ARRAY_BUFFER_BINDING: x.buffer, VERTEX_ATTRIB_ARRAY_ENABLED: x.on, VERTEX_ATTRIB_ARRAY_SIZE: x.a[0], VERTEX_ATTRIB_ARRAY_TYPE: x.a[1], VERTEX_ATTRIB_ARRAY_NORMALIZED: x.a[2], VERTEX_ATTRIB_ARRAY_STRIDE: x.a[3] }[p] : null; }
  getVertexAttribOffset(i: number) { return this.vao!.attrs.get(i).a[4]; }
  deleteVertexArray(o: any) { if (o) o.gone = true; }
  deleteTexture(o: any) { if (o) o.gone = true; }
  getExtension(name: string) { this.calls.push(name); return { loseContext: () => void (this.lost = true) }; }
  createTexture() { return { gl: this, how: {} as any, px: null }; }
  isTexture(o: any) { return o.gl === this; }
  bindTexture(t: string, o: any) { this.calls.push("texture"); if (this.mine(o, "texture") && t === "TEXTURE_2D") this.tex = o; }
  texImage2D(...a: any[]) { this.tex.px = a[8]?.slice() ?? null; }
  texParameteri(_: string, p: string, v: number) { this.tex.how[p] = v; }
  getTexParameter(_: string, p: string) { return this.tex.how[p] ?? 1; }
  createFramebuffer() { return { gl: this }; }
  bindFramebuffer(_: string, o: any) { this.fb = o; }
  deleteFramebuffer() {}
  framebufferTexture2D(...a: any[]) { this.fb.tex = a[3]; }
  checkFramebufferStatus() { return "FRAMEBUFFER_COMPLETE"; }
  readPixels(...a: any[]) { a[6].set(this.fb.tex.px); }
}
const share = (g: Fake) => shareGl(g as unknown as WebGL2RenderingContext);

test("the second drawing area draws with copies of what the first one made; the first one goes on with its own", () => {
  const one = new Fake(), two = new Fake();
  share(one);
  share(one);
  const quad = one.createVertexArray(), b = one.createBuffer();
  one.bindVertexArray(quad);
  one.bindBuffer("ARRAY_BUFFER", b);
  one.bufferData("ARRAY_BUFFER", new Uint8Array([1, 2, 3, 4]));
  one.vertexAttribPointer(0, 4, "FLOAT", false, 32, 0);
  one.enableVertexAttribArray(0);
  one.vertexAttribPointer(1, 4, "FLOAT", false, 32, 16);
  one.enableVertexAttribArray(1);
  const work = one.createVertexArray(), font = one.createTexture(), workTex = one.createTexture();
  one.bindTexture("TEXTURE_2D", font);
  one.texImage2D("TEXTURE_2D", 0, "RGB8", 2, 1, 0, "RGB", "UNSIGNED_BYTE", new Uint8Array([9, 8, 7, 255, 6, 5, 4, 255]));
  one.texParameteri("TEXTURE_2D", "TEXTURE_MIN_FILTER", 9729);
  one.bindVertexArray(work);
  one.bindTexture("TEXTURE_2D", workTex);

  share(two);
  const own = two.createVertexArray(), ownBuffer = two.createBuffer();
  two.bindVertexArray(own);
  assert.equal(two.vao, own);
  two.bindBuffer("ARRAY_BUFFER", ownBuffer);
  two.bindVertexArray(quad);
  assert.notEqual(two.vao, quad);
  assert.deepEqual([...two.vao!.attrs].map(([i, x]) => [i, x.a, x.on, x.buffer.gl === two, [...x.buffer.bytes]]), [[0, [4, "FLOAT", false, 32, 0], true, true, [1, 2, 3, 4]], [1, [4, "FLOAT", false, 32, 16], true, true, [1, 2, 3, 4]]]);
  assert.equal(two.array, ownBuffer, "what was bound stays bound");
  two.bindTexture("TEXTURE_2D", font);
  assert.deepEqual([[...two.tex.px], two.tex.how.TEXTURE_MIN_FILTER], [[9, 8, 7, 255, 6, 5, 4, 255], 9729]);

  const copy = two.vao, n = one.calls.length;
  two.bindVertexArray(null);
  two.bindVertexArray(quad);
  assert.equal(two.vao, copy, "made once");
  assert.equal(one.calls.length, n);
  assert.deepEqual([one.vao, one.tex, one.array, one.copyRead, one.fb], [work, workTex, b, null, null], "nothing of the first one's is left changed");
  one.bindVertexArray(quad);
  assert.equal(one.vao, quad, "its own things stay its own");
  assert.deepEqual([one.refused, two.refused], [[], []]);
});

test("made in another window than the first: the first gets a copy, and after that window is closed the next one, too", () => {
  const first = new Fake(), maker = new Fake(), next = new Fake();
  share(first);
  share(maker);
  const quad = maker.createVertexArray(), font = maker.createTexture();
  maker.bindVertexArray(quad);
  maker.bindBuffer("ARRAY_BUFFER", maker.createBuffer());
  maker.bufferData("ARRAY_BUFFER", new Uint8Array([5, 6]));
  maker.vertexAttribPointer(0, 2, "FLOAT", false, 0, 0);
  maker.enableVertexAttribArray(0);
  maker.bindTexture("TEXTURE_2D", font);
  maker.texImage2D("TEXTURE_2D", 0, "RGB8", 1, 1, 0, "RGB", "UNSIGNED_BYTE", new Uint8Array([3, 2, 1, 255]));
  const draws = (g: Fake) => {
    g.bindVertexArray(quad);
    g.bindTexture("TEXTURE_2D", font);
    assert.deepEqual([[...g.vao!.attrs.get(0).buffer.bytes], [...g.tex.px], g.vao!.gl === g, g.tex.gl === g], [[5, 6], [3, 2, 1, 255], true, true]);
  };
  draws(first);
  maker.lost = true;
  draws(first);
  share(next);
  draws(next);
  assert.deepEqual([first.refused, maker.refused, next.refused], [[], [], []]);
});

test("what can't be copied is passed on as before", () => {
  const one = new Fake(), two = new Fake();
  share(one);
  share(two);
  const indexed = one.createVertexArray();
  indexed.indexed = {};
  two.bindVertexArray(indexed);
  two.bindTexture("TEXTURE_2D", one.createTexture()); // its size isn't known
  assert.deepEqual(two.refused, ["vao", "texture"]);
});

test("the only drawing area is closed and made anew (Fallback Graphics on and off): the new one has what KiCad made once", () => {
  const old = new Fake(), next = new Fake();
  share(old);
  const array = (bytes: number) => {
    const v = old.createVertexArray();
    old.bindVertexArray(v);
    old.bindBuffer("ARRAY_BUFFER", old.createBuffer());
    old.bufferData("ARRAY_BUFFER", new Uint8Array(bytes).fill(7));
    old.vertexAttribPointer(0, 4, "FLOAT", false, 32, 0);
    old.enableVertexAttribArray(0);
    return v;
  };
  const texture = (px: Uint8Array | null) => {
    const t = old.createTexture();
    old.bindTexture("TEXTURE_2D", t);
    old.texImage2D("TEXTURE_2D", 0, "RGB8", 1, 1, 0, "RGB", "UNSIGNED_BYTE", px);
    return t;
  };
  const quad = array(192), board = array(65 * 1024), deleted = array(64), font = texture(new Uint8Array([1, 2, 3, 255])), target = texture(null);
  old.deleteVertexArray(deleted);
  const read: number[] = [], get = old.getBufferSubData.bind(old);
  old.getBufferSubData = (t: string, o: number, out: Uint8Array) => (read.push(out.length), get(t, o, out));
  (old.getExtension("WEBGL_lose_context") as { loseContext(): void }).loseContext(); // as wx.js closes it
  assert.deepEqual(read, [192], "neither a drawing's large buffers nor what was deleted is read");
  assert.equal(old.vao, deleted, "what was bound stays bound");

  share(next);
  next.bindVertexArray(quad);
  next.bindTexture("TEXTURE_2D", font);
  assert.deepEqual([next.refused, next.vao!.attrs.get(0).buffer.bytes.length, [...next.tex.px]], [[], 192, [1, 2, 3, 255]]);
  next.bindVertexArray(board);
  next.bindTexture("TEXTURE_2D", target);
  assert.deepEqual(next.refused, ["vao", "texture"], "the rest isn't kept: refused, as before");
});
