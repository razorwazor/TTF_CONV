# TTF → Roblox — Atlas Compiler

A browser-based dashboard that ports [TonyCifer/fancy-text's `TTFToRoblox`](https://github.com/TonyCifer/fancy-text/tree/main/TTFToRoblox)
tool to run entirely client-side. Drop in a `.ttf`/`.otf`, and it rasterizes
every glyph, packs them into a texture atlas, and writes the matching Lua
metadata module — no Python, no `bmfont.exe`, no upload to any server.

It's a static site (`index.html` + `style.css` + `app.js`), so it hosts for
free on GitHub Pages.

## How it works

The original pipeline was: `ProcessFont.py` calls the Windows-only
`bmfont.exe` to rasterize a `.ttf` into a `.png` atlas + `.fnt` file, then
reformats the `.fnt` into a `.lua` module for the Roblox `FancyText` module.

This version replaces that whole chain with [opentype.js](https://opentype.js.org/)
running in the browser:

1. **Parse** — `opentype.js` reads the uploaded font file directly.
2. **Measure & rasterize** — for every requested codepoint, the real glyph
   outline and font-unit metrics (advance width, bounding box) are pulled
   from the font and scaled to the chosen pixel size, then drawn to an
   offscreen `<canvas>` as white-on-transparent (so it can be tinted in
   Roblox like a normal `Image`/`ImageLabel`).
3. **Pack** — a shelf bin-packer lays the rasterized glyphs into a square
   atlas, same idea as BMFont's packing step.
4. **Export** — the packed rectangle plus `xoffset`/`yoffset`/`xadvance`
   for every character is written into a `.lua` module with the same shape
   `ProcessFont.py` produced:

   ```lua
   return {
       Atlas = "rbxassetid://0",
       OriginalSize = 64,
       Characters = {
           [65] = { x = 2, y = 2, width = 41, height = 46, xoffset = 2, yoffset = 14, xadvance = 45 },
           ...
       },
   }
   ```

## Hosting on GitHub Pages

1. Create a new repository (or use an existing one) and add these three
   files (`index.html`, `style.css`, `app.js`) plus this `README.md` to the
   repo root — or to a `/docs` folder if you'd rather keep them separate
   from other code.
2. Push to GitHub.
3. In the repo, go to **Settings → Pages**.
4. Under **Build and deployment → Source**, choose **Deploy from a
   branch**.
5. Pick the branch (usually `main`) and the folder (`/root` or `/docs`,
   matching where you put the files), then **Save**.
6. GitHub will give you a URL like `https://<username>.github.io/<repo>/`
   within a minute or two — that's your live dashboard.

No build step, no dependencies to install — everything is loaded from CDN
(`opentype.js`, Google Fonts) at page load.

## Using the output in Roblox

1. Compile an atlas on the page and download both files.
2. Upload the `.png` in Studio (or the Creator Dashboard) as a
   Decal/Image, and copy the asset id Roblox gives it.
3. Paste that id into the **Roblox image asset id** field on the page and
   download the `.lua` module again — it's rewritten instantly with
   `Atlas = "rbxassetid://<your id>"`, no recompiling needed.
4. Place the `.lua` file in `FancyText/Fonts/` in your Roblox project and
   reference it from the `FancyText` module as you would any other font.

## Notes & limitations

- Runs entirely in your browser — fonts you drop in are never uploaded
  anywhere.
- Glyphs are rendered solid white on a transparent background, which is
  the standard way to make a tintable font atlas for a game UI. If your
  `FancyText` version expects a different channel layout, adjust the
  `ctx.fillStyle` in `app.js`'s `compileAtlas()`.
- The packer is a simple shelf packer (sorted by glyph height, packed
  row by row) — good enough for a few hundred glyphs at a time. If a
  requested character range doesn't fit the chosen atlas size, the page
  tells you which glyphs were left out so you can bump the atlas size or
  reduce the font size and recompile.
- Only a single atlas page is produced (matching the original tool's
  behavior), so very large character sets at large font sizes may need a
  4096×4096 atlas or a smaller point size.

## Credit

Original concept, pipeline design, and the `FancyText` Roblox module:
[TonyCifer/fancy-text](https://github.com/TonyCifer/fancy-text). This
dashboard is an unofficial, from-scratch browser port of the conversion
step so it can run without Windows or a Python environment.
