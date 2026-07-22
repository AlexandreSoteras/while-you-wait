// Convert captured TUI ANSI frames into a self-contained animated SVG.
import fs from "node:fs";

const [rawPath, outPath] = process.argv.slice(2);
const FG = { 111: "#87afff", 114: "#87d787", 210: "#ff8787", 179: "#d7af5f", 245: "#8a8a8a", 231: "#ffffff" };
const BG = { 160: "#d70000", 61: "#5f5faf" };
const CW = 7.8, LH = 17, FS = 13, PAD = 16, COLS = 78;
const FRAME_S = 0.45;

const raw = fs.readFileSync(rawPath, "utf8")
  .replace(/\x1b\[\?25[lh]/g, "")
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1A\x1C-\x1F\x7F]/g, ""); // BEL & friends are invalid XML PCDATA
let frames = raw.split("\x1b[H\x1b[J").map((f) => f.replace(/\s+$/, "")).filter(Boolean);

// Dedupe consecutive frames, ignoring spinner-only changes (otherwise the
// braille spinner forces one frame per tick and bloats the loop).
const norm = (f) => f.replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, "⠿").replace(/· \d+s ·/g, "· Ns ·");
const uniq = [];
for (const f of frames) {
  if (uniq.length && norm(uniq[uniq.length - 1].f) === norm(f)) uniq[uniq.length - 1].w++;
  else uniq.push({ f, w: 1 });
}

// Parse one ANSI line into styled segments.
function parseLine(line) {
  const segs = [];
  let cur = { bold: false, dim: false, fg: null, bg: null };
  let text = "";
  const push = () => { if (text) { segs.push({ ...cur, text }); text = ""; } };
  const re = /\x1b\[([0-9;]*)m/g;
  let last = 0, m;
  while ((m = re.exec(line))) {
    text += line.slice(last, m.index);
    push();
    const codes = (m[1] || "0").split(";").map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) cur = { bold: false, dim: false, fg: null, bg: null };
      else if (c === 1) cur.bold = true;
      else if (c === 2) cur.dim = true;
      else if (c === 38 && codes[i + 1] === 5) { cur.fg = codes[i + 2]; i += 2; }
      else if (c === 48 && codes[i + 1] === 5) { cur.bg = codes[i + 2]; i += 2; }
    }
    last = re.lastIndex;
  }
  text += line.slice(last);
  push();
  return segs;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

let maxLines = 0;
const gs = uniq.map(({ f }, fi) => {
  const lines = f.split("\n");
  maxLines = Math.max(maxLines, lines.length);
  let out = `<g class="f f${fi}">`;
  lines.forEach((line, li) => {
    const y = PAD + li * LH;
    let col = 0;
    for (const seg of parseLine(line)) {
      const w = seg.text.length;
      const trimmed = seg.text.replace(/\s+$/, "");
      if (seg.bg != null) {
        out += `<rect x="${(PAD + col * CW).toFixed(1)}" y="${y}" width="${(w * CW).toFixed(1)}" height="${LH}" fill="${BG[seg.bg] ?? "#333"}"/>`;
      }
      if (trimmed) {
        const style = [
          seg.bg != null ? `fill:#ffffff` : seg.fg != null ? `fill:${FG[seg.fg] ?? "#ccc"}` : "fill:#c8ccd4",
          seg.bold ? "font-weight:bold" : "",
          seg.dim ? "opacity:.55" : "",
        ].filter(Boolean).join(";");
        out += `<text x="${(PAD + col * CW).toFixed(1)}" y="${(y + FS).toFixed(1)}" textLength="${(trimmed.length * CW).toFixed(1)}" lengthAdjust="spacingAndGlyphs" style="${style}" xml:space="preserve">${esc(trimmed)}</text>`;
      }
      col += w;
    }
  });
  return out + "</g>";
});

for (const u of uniq) u.w = Math.min(u.w, 3); // cap dwell time per frame
const totalW = uniq.reduce((a, u) => a + u.w, 0);
const D = (totalW * FRAME_S).toFixed(1);
let acc = 0;
const keyframes = uniq.map((u, i) => {
  const p0 = (acc / totalW) * 100;
  acc += u.w;
  const p1 = (acc / totalW) * 100;
  const fx = (n) => n.toFixed(3);
  const before = p0 > 0 ? `0%,${fx(p0 - 0.001)}%{opacity:0}` : "";
  const after = p1 < 100 ? `${fx(p1)}%,100%{opacity:0}` : "";
  return `.f${i}{animation-name:k${i}}@keyframes k${i}{${before}${fx(p0)}%,${fx(p1 - 0.001)}%{opacity:1}${after}}`;
}).join("\n");

const W = COLS * CW + PAD * 2;
const H = maxLines * LH + PAD * 2 + 14;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W.toFixed(0)} ${(H + 26).toFixed(0)}" font-family="ui-monospace,Consolas,Menlo,monospace" font-size="${FS}">
<style>.f{opacity:0;animation-duration:${D}s;animation-iteration-count:infinite}
${keyframes}</style>
<clipPath id="win"><rect width="${W.toFixed(0)}" height="${(H + 26).toFixed(0)}" rx="10"/></clipPath>
<rect width="100%" height="100%" rx="10" fill="#0d1017"/>
<circle cx="22" cy="17" r="5" fill="#ff5f57"/><circle cx="40" cy="17" r="5" fill="#febc2e"/><circle cx="58" cy="17" r="5" fill="#28c840"/>
<text x="${(W / 2).toFixed(0)}" y="21" text-anchor="middle" style="fill:#5a6070" font-size="11">wyw tui — while-you-wait</text>
<g transform="translate(0,26)" clip-path="url(#win)">
${gs.join("\n")}
</g>
</svg>`;

fs.writeFileSync(outPath, svg);
console.log(`frames: ${uniq.length} (dedup from ${frames.length}) · duration: ${D}s · size: ${(svg.length / 1024).toFixed(0)} KB`);
