/* Build Linux-UAC-Analyzer.ico from rendered PNGs.
   Usage: node build-ico.js <pngDir> <out.ico>
   <pngDir> holds 16.png 20.png 24.png 32.png 40.png 48.png 64.png 256.png (RGBA, 8-bit), rendered
   from Linux-UAC-Analyzer-small.svg (<=24px) and Linux-UAC-Analyzer.svg (32px+) with headless Edge:
     msedge --headless=new --default-background-color=00000000 --window-size=N,N --screenshot=N.png icon.html
   Sizes up to 64 are stored as 32-bit BMP/DIB entries (what every Win32 icon loader handles);
   256 is stored as PNG (Vista+ convention, keeps the file small). */
var fs = require("fs"), path = require("path"), zlib = require("zlib");
var SIZES = [16, 20, 24, 32, 40, 48, 64, 256];

function decodePng(buf) {
  var pos = 8, w = 0, h = 0, idat = [];
  while (pos < buf.length) {
    var len = buf.readUInt32BE(pos), type = buf.toString("ascii", pos + 4, pos + 8), data = buf.slice(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error("need 8-bit RGBA non-interlaced PNG");
    } else if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  var raw = zlib.inflateSync(Buffer.concat(idat)), bpp = 4, stride = w * bpp, out = Buffer.alloc(h * stride);
  for (var y = 0; y < h; y++) {
    var f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (var x = 0; x < stride; x++) {
      var a = x >= bpp ? out[dst + x - bpp] : 0, b = y ? out[dst - stride + x] : 0, c = (x >= bpp && y) ? out[dst - stride + x - bpp] : 0, v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      out[dst + x] = v & 255;
    }
  }
  return { w: w, h: h, rgba: out };
}

function dibEntry(img) {
  var w = img.w, h = img.h, maskStride = Math.ceil(w / 32) * 4;
  var hdr = Buffer.alloc(40);
  hdr.writeUInt32LE(40, 0); hdr.writeInt32LE(w, 4); hdr.writeInt32LE(h * 2, 8);
  hdr.writeUInt16LE(1, 12); hdr.writeUInt16LE(32, 14);
  hdr.writeUInt32LE(w * h * 4 + maskStride * h, 20);
  var px = Buffer.alloc(w * h * 4), mask = Buffer.alloc(maskStride * h);
  for (var y = 0; y < h; y++) {
    var row = h - 1 - y;   // DIBs are stored bottom-up
    for (var x = 0; x < w; x++) {
      var s = (y * w + x) * 4, d = (row * w + x) * 4;
      px[d] = img.rgba[s + 2]; px[d + 1] = img.rgba[s + 1]; px[d + 2] = img.rgba[s]; px[d + 3] = img.rgba[s + 3];
      if (img.rgba[s + 3] === 0) mask[row * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([hdr, px, mask]);
}

var dir = process.argv[2], outFile = process.argv[3];
if (!dir || !outFile) { console.error("usage: node build-ico.js <pngDir> <out.ico>"); process.exit(1); }
var entries = SIZES.map(function (s) {
  var png = fs.readFileSync(path.join(dir, s + ".png")), img = decodePng(png);
  if (img.w !== s || img.h !== s) throw new Error(s + ".png is " + img.w + "x" + img.h);
  return { size: s, data: s >= 256 ? png : dibEntry(img) };
});
var head = Buffer.alloc(6 + 16 * entries.length), off = head.length;
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(entries.length, 4);
entries.forEach(function (e, i) {
  var o = 6 + i * 16;
  head[o] = e.size >= 256 ? 0 : e.size; head[o + 1] = e.size >= 256 ? 0 : e.size;
  head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(e.data.length, o + 8); head.writeUInt32LE(off, o + 12);
  off += e.data.length;
});
fs.writeFileSync(outFile, Buffer.concat([head].concat(entries.map(function (e) { return e.data; }))));
console.log(outFile + ": " + off + " bytes, sizes " + SIZES.join("/"));
