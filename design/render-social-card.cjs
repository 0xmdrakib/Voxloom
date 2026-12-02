const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.VOXLOOM_PLAYWRIGHT
  ? path.join(process.env.VOXLOOM_PLAYWRIGHT, 'playwright')
  : 'playwright');

const assets = path.join(__dirname, '..', 'website', 'dist', 'assets');
const inline = (filename, mime) => 'data:' + mime + ';base64,' +
  fs.readFileSync(path.join(assets, filename)).toString('base64');
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<style>
  @font-face { font-family: DM; src: url(${inline('dm-sans.woff2', 'font/woff2')}); font-weight:400 750; }
  @font-face { font-family: Instrument; src: url(${inline('instrument-serif-italic.woff2', 'font/woff2')}); font-style:italic; }
  * { box-sizing: border-box; }
  body { margin:0; background:#f8f7f2; color:#213c30; font-family:DM,sans-serif; }
  main { isolation:isolate; position:relative; display:grid; place-items:center; width:1200px; height:630px; overflow:hidden; }
  main::after { content:""; position:absolute; inset:18px; border:1px solid #213c3044; border-radius:24px; pointer-events:none; }
  .arc { position:absolute; z-index:-1; width:550px; height:560px; top:110px; left:-355px; border:64px solid #dce5fb; border-radius:50%; transform:rotate(-24deg); }
  .photo {
    position:absolute; z-index:-1; right:-98px; top:-16px; width:360px; height:665px;
    border-radius:58% 0 0 58%; transform:rotate(10deg); object-fit:cover; object-position:58% center;
  }
  .wordmark { display:inline-flex; align-items:center; gap:10px; font-weight:750; font-size:32px; letter-spacing:-.07em; }
  .wordmark img { width:38px; height:38px; }
  .copy { width:594px; text-align:center; }
  h1 { margin:30px 0 24px; font-size:72px; font-weight:750; line-height:.98; letter-spacing:-.065em; }
  em { display:block; font-family:Instrument,Georgia,serif; font-size:86px; font-weight:400; letter-spacing:-.026em; }
  .underline { position:relative; display:inline-block; }
  .underline::after {
    content:""; position:absolute; z-index:-1; bottom:-7px; left:-1px; right:-1px;
    height:18px; border-bottom:6px solid #b4c6ee; border-radius:0 0 60% 52%; transform:rotate(-4deg);
  }
  p { margin:0; color:#475950; font-size:24px; }
  .bars { position:absolute; left:60px; top:293px; display:flex; gap:13px; align-items:center; height:70px; color:#46604c; }
  .bars span { width:6px; height:var(--height); border-radius:8px; background:currentColor; }
</style></head><body>
<main>
 <div class="arc" aria-hidden="true"></div>
 <div class="bars" aria-hidden="true"><span style="--height:20px"></span><span style="--height:44px"></span><span style="--height:64px"></span><span style="--height:30px"></span></div>
 <img class="photo" src="${inline('studio-microphone.webp', 'image/webp')}" alt="">
 <div class="copy">
  <div class="wordmark"><img src="${inline('voxloom-mark.svg', 'image/svg+xml')}" alt="">Voxloom.</div>
  <h1>Give your words <em>a voice of <span class="underline">their own.</span></em></h1>
  <p>A local voice studio for Windows</p>
 </div>
</main></body></html>`;

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(assets, 'voxloom-social.jpg'), type: 'jpeg', quality: 91 });
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
