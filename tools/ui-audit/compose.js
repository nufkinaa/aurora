// Puts pictures side by side with a caption each, as one picture.
// usage: node compose.js out.jpg "Title" "label|path[|crop x,y,w,h]" ...
const fs = require("fs"), path = require("path");
const { chromium } = require("C:/elia/aurora/node_modules/playwright-core");
const [, , out, title, ...items] = process.argv;
(async () => {
  const cells = items.map((it) => {
    const [label, p, crop] = it.split("|");
    if (!fs.existsSync(p)) return `<figure><figcaption>${label}</figcaption><div style="padding:20px;color:#f88">missing ${path.basename(p)}</div></figure>`;
    const b64 = fs.readFileSync(p).toString("base64");
    const src = `data:image/jpeg;base64,${b64}`;
    if (crop) {
      const [x, y, w, h] = crop.split(",").map(Number);
      return `<figure><figcaption>${label}</figcaption><div class="crop" style="width:${w}px;height:${h}px"><img src="${src}" style="margin-left:-${x}px;margin-top:-${y}px"></div></figure>`;
    }
    return `<figure><figcaption>${label}</figcaption><img src="${src}"></figure>`;
  }).join("");
  const html = `<!doctype html><meta charset="utf8"><style>
    body{margin:0;background:#0d0e16;color:#f3f4f8;font:600 22px/1.3 "Segoe UI",system-ui,sans-serif;padding:28px;display:inline-block}
    h1{font-size:30px;margin:0 0 20px;font-weight:800}
    .row{display:grid;grid-template-columns:repeat(${process.env.GRID_COLS || items.length},max-content);gap:22px 28px;align-items:end}
    figure{margin:0}
    figcaption{margin:0 0 10px;color:#b9bfd2;font-size:22px}
    figcaption b{color:#fff}
    img{display:block;border-radius:10px;max-width:none} .crop,figure>img{zoom:${process.env.ZOOM || 1}}
    .crop{overflow:hidden;border-radius:10px;border:1px solid rgba(255,255,255,.14)}
    .crop img{border-radius:0}
    figure>img{border:1px solid rgba(255,255,255,.14)}
  </style><h1>${title}</h1><div class="row">${cells}</div>`;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.setContent(html);
  await page.waitForTimeout(300);
  const el = await page.$("body");
  await el.screenshot({ path: out, type: "jpeg", quality: 86 });
  await browser.close();
  console.log("wrote", out);
})();
