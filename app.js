/* TTF -> Roblox atlas compiler
   Entirely client-side port of ProcessFont.py / BMFont for GitHub Pages.
   Pipeline: opentype.js parses the font -> each glyph is rasterized to a
   path with real font-unit metrics -> a shelf packer lays glyphs into a
   square atlas -> the same x/y/width/height/xoffset/yoffset/xadvance
   fields BMFont produced are written back out as a Lua module.
*/

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const dropzone   = $("dropzone");
  const fileInput  = $("fileInput");
  const dzTitle    = $("dzTitle");
  const dzFontName = $("dzFontName");
  const compileBtn = $("compileBtn");
  const statusEl   = $("status");
  const charsetSel = $("charset");
  const customRow  = $("customRangeRow");
  const output     = $("output");

  let loadedFont = null;   // opentype.js Font
  let sourceName = "font"; // for default filenames
  let compiled   = null;   // { chars, atlasSize, fontSize, canvas }

  // ---------------- file loading ----------------

  function setStatus(msg, kind) {
    statusEl.textContent = msg || "";
    statusEl.className = "status" + (kind ? " " + kind : "");
  }

  async function loadFontFile(file) {
    setStatus("Reading " + file.name + " …");
    dropzone.classList.remove("has-font");
    compileBtn.disabled = true;
    try {
      const buf = await file.arrayBuffer();
      const font = opentype.parse(buf);
      loadedFont = font;
      sourceName = file.name.replace(/\.[^.]+$/, "") || "font";
      const family = safeFontFamily(font) || sourceName;
      dzTitle.textContent = file.name;
      dzFontName.hidden = false;
      dzFontName.textContent = `${family} — ${font.glyphs.length} glyphs, ${font.unitsPerEm} units/em`;
      dropzone.classList.add("has-font");
      compileBtn.disabled = false;
      setStatus("Ready to compile.", "ok");
    } catch (err) {
      console.error(err);
      loadedFont = null;
      compileBtn.disabled = true;
      setStatus("Couldn't parse that file — is it a valid .ttf or .otf? (" + (err.message || err) + ")", "error");
    }
  }

  function safeFontFamily(font) {
    try {
      return font.getEnglishName("fontFamily") || font.getEnglishName("fullName");
    } catch {
      return null;
    }
  }

  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener("change", () => {
    if (fileInput.files[0]) loadFontFile(fileInput.files[0]);
  });
  ["dragenter", "dragover"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.add("drag"); })
  );
  ["dragleave", "drop"].forEach((evt) =>
    dropzone.addEventListener(evt, (e) => { e.preventDefault(); dropzone.classList.remove("drag"); })
  );
  dropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer.files[0];
    if (file) loadFontFile(file);
  });

  charsetSel.addEventListener("change", () => {
    customRow.hidden = charsetSel.value !== "custom";
  });

  const occupyMaxEl = $("occupyMax");
  const fontSizeEl = $("fontSize");
  const atlasSizeEl = $("atlasSize");
  occupyMaxEl.addEventListener("change", () => {
    const on = occupyMaxEl.checked;
    fontSizeEl.disabled = on;
    atlasSizeEl.disabled = on;
    if (on) atlasSizeEl.value = "1024";
  });

  // ---------------- codepoint sets ----------------

  function codepointList() {
    const mode = charsetSel.value;
    if (mode === "ascii") return range(32, 126);
    if (mode === "latin1") return range(32, 255);
    const from = clampInt($("rangeFrom").value, 0, 65535, 32);
    const to   = clampInt($("rangeTo").value, 0, 65535, 126);
    return range(Math.min(from, to), Math.max(from, to));
  }

  function range(a, b) {
    const out = [];
    for (let i = a; i <= b; i++) out.push(i);
    return out;
  }

  function clampInt(v, min, max, fallback) {
    const n = parseInt(v, 10);
    if (Number.isNaN(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  // ---------------- glyph metrics ----------------

  function getGlyphMetrics(font, code, fontSize) {
    let glyph;
    try {
      glyph = font.charToGlyph(String.fromCodePoint(code));
    } catch {
      return null;
    }
    if (!glyph || (glyph.index === 0 && code !== 0)) return null; // unmapped -> .notdef

    const scale = fontSize / font.unitsPerEm;
    const ascentPx = font.ascender * scale;
    const advance = Math.round((glyph.advanceWidth || 0) * scale);

    let bbox;
    try { bbox = glyph.getBoundingBox(); } catch { bbox = null; }

    const hasInk = bbox && isFinite(bbox.x1) && isFinite(bbox.x2) &&
                   (bbox.x2 - bbox.x1) > 0 && (bbox.y2 - bbox.y1) > 0;

    if (!hasInk) {
      return { code, glyph, width: 0, height: 0, xoffset: 0, yoffset: 0, xadvance: advance, bx1: 0, by2: 0 };
    }

    const width  = Math.max(1, Math.ceil((bbox.x2 - bbox.x1) * scale));
    const height = Math.max(1, Math.ceil((bbox.y2 - bbox.y1) * scale));
    const xoffset = Math.round(bbox.x1 * scale);
    const yoffset = Math.round(ascentPx - bbox.y2 * scale);

    return {
      code, glyph, width, height, xoffset, yoffset, xadvance: advance,
      bx1: bbox.x1 * scale, by2: bbox.y2 * scale,
    };
  }

  // ---------------- shelf packer ----------------

  function packGlyphs(items, atlasSize, gap) {
    const sorted = [...items].sort((a, b) => b.height - a.height);
    let cx = gap, cy = gap, rowH = 0;
    const packed = [], overflow = [];
    for (const it of sorted) {
      if (cx + it.width + gap > atlasSize) {
        cx = gap;
        cy += rowH + gap;
        rowH = 0;
      }
      if (cy + it.height + gap > atlasSize) {
        overflow.push(it);
        continue;
      }
      packed.push({ ...it, x: cx, y: cy });
      cx += it.width + gap;
      if (it.height > rowH) rowH = it.height;
    }
    return { packed, overflow };
  }

  // ---------------- auto-fit (Occupy max) ----------------

  // Does every requested codepoint pack into atlasSize at this font size
  // with zero overflow? Cheap: metrics + packing only, no rasterizing.
  function fitsAtSize(codes, fontSize, atlasSize, padding) {
    const inked = [];
    for (const code of codes) {
      const m = getGlyphMetrics(loadedFont, code, fontSize);
      if (m && m.width > 0 && m.height > 0) inked.push(m);
    }
    const { overflow } = packGlyphs(inked, atlasSize, padding);
    return overflow.length === 0;
  }

  // Binary search the largest integer font size that still fits, so the
  // atlas ends up as full as the packer can manage (max occupancy).
  function findMaxFittingFontSize(codes, atlasSize, padding, minSize, maxSize) {
    if (!fitsAtSize(codes, minSize, atlasSize, padding)) return minSize;
    let lo = minSize, hi = maxSize, best = minSize;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (fitsAtSize(codes, mid, atlasSize, padding)) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  // ---------------- compile ----------------

  compileBtn.addEventListener("click", () => {
    if (!loadedFont) return;
    try {
      compileAtlas();
    } catch (err) {
      console.error(err);
      setStatus("Compile failed: " + (err.message || err), "error");
    }
  });

  function compileAtlas() {
    const padding = clampInt($("padding").value, 0, 16, 2);
    const codes = codepointList();
    const occupyMax = occupyMaxEl.checked;

    let fontSize, atlasSize;
    if (occupyMax) {
      atlasSize = 1024;
      setStatus("Occupy max: finding the largest font size that still fits…");
      fontSize = findMaxFittingFontSize(codes, atlasSize, padding, 8, 1024);
      fontSizeEl.value = fontSize;
    } else {
      fontSize = clampInt(fontSizeEl.value, 8, 256, 64);
      atlasSize = parseInt(atlasSizeEl.value, 10);
    }

    setStatus("Rasterizing glyphs…");

    const metrics = [];
    for (const code of codes) {
      const m = getGlyphMetrics(loadedFont, code, fontSize);
      if (m) metrics.push(m);
    }
    if (metrics.length === 0) {
      setStatus("None of the requested codepoints exist in this font.", "error");
      return;
    }

    const inked = metrics.filter((m) => m.width > 0 && m.height > 0);
    const blank = metrics.filter((m) => !(m.width > 0 && m.height > 0));

    const { packed, overflow } = packGlyphs(inked, atlasSize, padding);

    const canvas = document.createElement("canvas");
    canvas.width = atlasSize;
    canvas.height = atlasSize;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, atlasSize, atlasSize);
    ctx.fillStyle = "#ffffff";

    const chars = {};
    let inkedArea = 0;

    for (const g of packed) {
      const penX = g.x - g.bx1;
      const penY = g.y + g.by2;
      const path = g.glyph.getPath(penX, penY, fontSize);
      path.fill = "#ffffff";
      path.draw(ctx);
      chars[g.code] = {
        x: g.x, y: g.y, width: g.width, height: g.height,
        xoffset: g.xoffset, yoffset: g.yoffset, xadvance: g.xadvance,
      };
      inkedArea += g.width * g.height;
    }
    for (const b of blank) {
      chars[b.code] = { x: 0, y: 0, width: 0, height: 0, xoffset: 0, yoffset: 0, xadvance: b.xadvance };
    }

    const unitScale = fontSize / loadedFont.unitsPerEm;
    const ascentPx = loadedFont.ascender * unitScale;
    const descentPx = Math.abs(loadedFont.descender * unitScale);
    compiled = { chars, atlasSize, fontSize, canvas, ascentPx, descentPx, glyphCount: Object.keys(chars).length };

    renderOutput(compiled, overflow, codes.length);
    setStatus(`Compiled ${compiled.glyphCount} of ${codes.length} requested codepoints.`, "ok");
  }

  // ---------------- render output UI ----------------

  function renderOutput(data, overflow, requestedCount) {
    output.hidden = false;

    // atlas preview
    const previewCanvas = $("atlasCanvas");
    previewCanvas.width = data.atlasSize;
    previewCanvas.height = data.atlasSize;
    previewCanvas.getContext("2d").drawImage(data.canvas, 0, 0);

    // hit layer for hover readout
    const hitLayer = $("hitLayer");
    hitLayer.innerHTML = "";
    const codes = Object.keys(data.chars).map(Number).sort((a, b) => a - b);
    let inkedArea = 0;
    for (const code of codes) {
      const c = data.chars[code];
      if (c.width === 0 || c.height === 0) continue;
      inkedArea += c.width * c.height;
      const hit = document.createElement("div");
      hit.className = "glyph-hit";
      hit.style.left   = (c.x / data.atlasSize * 100) + "%";
      hit.style.top    = (c.y / data.atlasSize * 100) + "%";
      hit.style.width  = (c.width / data.atlasSize * 100) + "%";
      hit.style.height = (c.height / data.atlasSize * 100) + "%";
      hit.addEventListener("mouseenter", () => showReadout(code, c));
      hitLayer.appendChild(hit);
    }
    hitLayer.addEventListener("mouseleave", () => showSummary(data, inkedArea));

    showSummary(data, inkedArea);

    // overflow warning
    const warn = $("overflowWarning");
    if (overflow.length > 0) {
      warn.hidden = false;
      warn.textContent = `${overflow.length} glyph(s) didn't fit in a ${data.atlasSize}×${data.atlasSize} atlas and were left out. Try a larger atlas size or a smaller font size and recompile.`;
    } else {
      warn.hidden = true;
    }

    // proof line
    drawProof();

    // export filenames
    $("pngName").textContent = sourceName + ".png";
    $("luaName").textContent = sourceName + ".lua";

    output.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function showSummary(data, inkedArea) {
    $("readoutBody").innerHTML = `
      <div class="ro-row"><dt>glyphs</dt><dd>${data.glyphCount}</dd></div>
      <div class="ro-row"><dt>font size</dt><dd>${data.fontSize}px</dd></div>
      <div class="ro-row"><dt>atlas</dt><dd>${data.atlasSize}×${data.atlasSize}</dd></div>
      <div class="ro-row"><dt>occupancy</dt><dd>${((inkedArea / (data.atlasSize * data.atlasSize)) * 100).toFixed(1)}%</dd></div>
    `;
  }

  function showReadout(code, c) {
    const ch = String.fromCodePoint(code);
    const label = code === 32 ? "space" : /\s/.test(ch) ? "(ws)" : ch;
    $("readoutBody").innerHTML = `
      <div class="ro-row"><dt>char</dt><dd>${escapeHtml(label)}</dd></div>
      <div class="ro-row"><dt>code</dt><dd>${code}</dd></div>
      <div class="ro-row"><dt>x, y</dt><dd>${c.x}, ${c.y}</dd></div>
      <div class="ro-row"><dt>w × h</dt><dd>${c.width} × ${c.height}</dd></div>
      <div class="ro-row"><dt>xoffset</dt><dd>${c.xoffset}</dd></div>
      <div class="ro-row"><dt>yoffset</dt><dd>${c.yoffset}</dd></div>
      <div class="ro-row"><dt>xadvance</dt><dd>${c.xadvance}</dd></div>
    `;
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  // ---------------- proof line ----------------

  function drawProof() {
    const canvas = $("proofCanvas");
    const ctx = canvas.getContext("2d");
    const text = $("proofText").value || "";
    const dpr = window.devicePixelRatio || 1;
    const pad = 16;
    const lineHeightPx = compiled.ascentPx + compiled.descentPx;
    const canvasHeight = Math.max(60, Math.ceil(lineHeightPx + pad * 2));
    const topOfLine = pad;

    // measure
    let widthPx = pad * 2;
    for (const ch of text) {
      const c = compiled.chars[ch.codePointAt(0)];
      widthPx += c ? c.xadvance : compiled.fontSize * 0.5;
    }
    widthPx = Math.max(Math.ceil(widthPx), canvas.parentElement.clientWidth || 300);

    canvas.style.width = widthPx + "px";
    canvas.style.height = canvasHeight + "px";
    canvas.width = widthPx * dpr;
    canvas.height = canvasHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, widthPx, canvasHeight);

    let cursor = pad;
    for (const ch of text) {
      const code = ch.codePointAt(0);
      const c = compiled.chars[code];
      if (!c) { cursor += compiled.fontSize * 0.5; continue; }
      if (c.width > 0 && c.height > 0) {
        const destY = topOfLine + c.yoffset;
        ctx.drawImage(
          compiled.canvas,
          c.x, c.y, c.width, c.height,
          cursor + c.xoffset, destY, c.width, c.height
        );
      }
      cursor += c.xadvance;
    }
  }

  $("proofText").addEventListener("input", () => { if (compiled) drawProof(); });

  // ---------------- exports ----------------

  function buildLuaSource(atlasId, originalSize, chars) {
    const codes = Object.keys(chars).map(Number).sort((a, b) => a - b);
    let s = "return {\n";
    s += `\tAtlas = "${atlasId}",\n`;
    s += `\tOriginalSize = ${originalSize},\n`;
    s += "\tCharacters = {\n";
    for (const code of codes) {
      const c = chars[code];
      s += `\t\t[${code}] = { x = ${c.x}, y = ${c.y}, width = ${c.width}, height = ${c.height}, xoffset = ${c.xoffset}, yoffset = ${c.yoffset}, xadvance = ${c.xadvance} },\n`;
    }
    s += "\t},\n}\n";
    return s;
  }

  function download(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  $("downloadPng").addEventListener("click", () => {
    if (!compiled) return;
    compiled.canvas.toBlob((blob) => download(sourceName + ".png", blob), "image/png");
  });

  $("downloadLua").addEventListener("click", () => {
    if (!compiled) return;
    const id = $("assetId").value.trim() || "0";
    const atlasStr = /^\d+$/.test(id) ? `rbxassetid://${id}` : id;
    const src = buildLuaSource(atlasStr, compiled.fontSize, compiled.chars);
    download(sourceName + ".lua", new Blob([src], { type: "text/plain" }));
  });

})();
