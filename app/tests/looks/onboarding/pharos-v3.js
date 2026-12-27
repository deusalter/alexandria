// Direction 4: The Pharos (v3) — the 6 stills requested for 1, 2, and 3:
//   1a. Monumental Pharos on causeway + harbour + smallest boat, black sea, first spark (silence)
//   1b. The fire catches, one soft stripe-free body of light pours across the water (silence)
//   1c. The light runs over the water towards you, and "Alexandria" appears in it (only that word)
//   s1. Station 1: beam falls on real Reader page; you draw over a sentence and it stays marked
//   s2. Station 2: that sentence lifts off as a light into the real Cloisonné sky; touch it to return
//   s3. Station 3: beam falls on an empty sheet; you write a line, and the mark waits beside it to quote
import { runPharosV3Draws } from './pharos-v3-art.js';

function pageShell({ theme = 'mordant', light = 'night', css = '', body = '', draws = [] }) {
  const html = `<!DOCTYPE html>
<html lang="en" data-theme="${theme}" data-light="${light}">
<head>
<meta charset="utf-8">
<title>Alexandria — The Pharos</title>
<link rel="stylesheet" href="/ui/fonts/fonts.css">
<link rel="stylesheet" href="/ui/css/scale.css">
<link rel="stylesheet" href="/ui/themes/mordant/theme.css">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0; width: 100%; height: 100%; overflow: hidden;
    background: #050404; color: #ECE0C8;
    font-family: "Libre Caslon Text", Georgia, serif;
    -webkit-font-smoothing: antialiased;
  }
  main#main { position: relative; width: 100vw; height: 100vh; overflow: hidden; }
  canvas.full { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
  .st-foot {
    position: absolute; left: 52px; right: 52px; bottom: 38px; z-index: 8;
    display: flex; justify-content: space-between; align-items: baseline;
    font-family: "Alegreya", Georgia, serif; font-size: 18px; color: #E2D1B4;
    text-shadow: 0 2px 14px rgba(0, 0, 0, 0.9);
  }
  .st-say { font-style: italic; }
  .st-pass {
    color: #C7B59A; font-size: 16.5px;
    border-bottom: 1px solid rgba(199, 181, 154, 0.42); padding-bottom: 2px;
  }
  ${css}
</style>
</head>
<body class="even">
<main id="main">${body}</main>
</body>
</html>`;
  return { html, draws };
}

export const pharosV3Stills = [
  // 1a. Black sea, monumental 3/4-height Pharos of Alexandria, causeway, harbour, smallest boat, first spark (silence)
  {
    name: 'pharos-1a-dark',
    build: () => pageShell({
      body: `<canvas id="c-1a" class="full"></canvas>`,
      draws: [{ id: 'c-1a', w: 1920, h: 1080, fn: '1a-dark' }],
    }),
  },

  // 1b. The fire catches (real fire, not a bulb!), one soft stripe-free body of light runs over the water (silence)
  {
    name: 'pharos-1b-fire',
    build: () => pageShell({
      body: `<canvas id="c-1b" class="full"></canvas>`,
      draws: [{ id: 'c-1b', w: 1920, h: 1080, fn: '1b-fire' }],
    }),
  },

  // 1c. The light runs towards the person, and "Alexandria" stands in it — NO other words
  {
    name: 'pharos-1c-name',
    build: () => pageShell({
      css: `
        .ph-wordmark {
          position: absolute; left: 59vw; top: 44vh; z-index: 6;
          transform: translate(-50%, -50%);
          margin: 0;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; font-size: 108px; line-height: 1;
          color: #FCF3E0;
          text-shadow: 0 2px 42px rgba(248, 198, 114, 0.44), 0 6px 26px rgba(0, 0, 0, 0.65);
          letter-spacing: 0.012em;
        }
      `,
      body: `
        <canvas id="c-1c" class="full"></canvas>
        <h1 class="ph-wordmark">Alexandria</h1>
      `,
      draws: [{ id: 'c-1c', w: 1920, h: 1080, fn: '1c-name' }],
    }),
  },

  // Station 1: Beam falls on one real open Reader page; you draw over a sentence and it stays marked
  {
    name: 'pharos-s1-mark',
    build: () => pageShell({
      theme: 'mordant',
      light: 'day',
      css: `
        .s1-leaf {
          position: relative; z-index: 6;
          width: min(860px, 52vw); margin: 10vh auto 0;
          padding: 58px 72px 66px;
          background: rgba(243, 237, 221, 0.97);
          color: #24201C;
          border: 1px solid rgba(36, 32, 28, 0.16);
          box-shadow:
            inset 1px 1px 0 rgba(255, 255, 255, 0.56),
            0 0 90px rgba(244, 196, 116, 0.22),
            0 32px 84px rgba(0, 0, 0, 0.62);
        }
        .s1-book {
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 17px; color: #6E5E4C; margin-bottom: 14px;
        }
        .s1-title {
          margin: 0 0 30px;
          font-family: "IM Fell Double Pica", Georgia, serif;
          font-style: italic; font-weight: 400; font-size: 58px; line-height: 1.04;
          color: #24201C;
        }
        .s1-p {
          margin: 0 0 22px;
          font-family: "Libre Caslon Text", Georgia, serif;
          font-size: 20.5px; line-height: 1.66; color: #24201C;
        }
        .s1-drop::first-letter {
          float: left; font-family: "IM Fell Double Pica", Georgia, serif;
          font-size: 72px; line-height: 0.82; padding: 6px 12px 0 0; color: #A93E19;
        }
        .s1-hl {
          background: linear-gradient(180deg, transparent 8%, rgba(224, 169, 46, 0.42) 12%, rgba(224, 169, 46, 0.42) 90%, transparent 95%);
          color: inherit; padding: 1px 2px;
          box-decoration-break: clone; -webkit-box-decoration-break: clone;
        }
        .s1-end-spark {
          display: inline-block; width: 9px; height: 9px; border-radius: 50%;
          margin-left: 4px; vertical-align: middle;
          background: #FFF6DC;
          box-shadow: 0 0 0 2px rgba(169, 62, 25, 0.55), 0 0 18px 5px rgba(244, 190, 92, 0.85);
        }
        .s1-kept {
          margin-top: 28px; padding-top: 18px;
          border-top: 1px solid rgba(110, 94, 76, 0.25);
          display: flex; justify-content: space-between; align-items: baseline;
          font-family: "Alegreya", Georgia, serif; font-size: 17px; color: #6E5E4C;
        }
        .s1-next {
          color: #A93E19; font-style: italic; font-size: 18px;
          border-bottom: 1.5px solid #A93E19; padding-bottom: 2px;
        }
      `,
      body: `
        <canvas id="c-s1" class="full"></canvas>
        <article class="s1-leaf">
          <div class="s1-book">Moby-Dick · Herman Melville</div>
          <h1 class="s1-title">Loomings</h1>
          <p class="s1-p s1-drop">Call me Ishmael. <mark class="s1-hl">Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.</mark><span class="s1-end-spark" aria-hidden="true"></span> It is a way I have of driving off the spleen and regulating the circulation.</p>
          <p class="s1-p">Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people’s hats off—then, I account it high time to get to sea as soon as I can.</p>
          <div class="s1-kept">
            <span>Marked in your hand</span>
            <button class="s1-next" type="button">Watch it rise</button>
          </div>
        </article>
        <div class="st-foot">
          <span class="st-say">Draw over a sentence to keep it.</span>
          <button class="st-pass" type="button">Skip</button>
        </div>
      `,
      draws: [{ id: 'c-s1', w: 1920, h: 1080, fn: 's1-mark' }],
    }),
  },

  // Station 2: That sentence lifts off as a light and takes its place in the sky; touch it to return
  {
    name: 'pharos-s2-sky',
    build: () => pageShell({
      css: `
        /* The open page resting lower-left as the marked sentence lifts out of it into the sky */
        .s2-origin {
          position: absolute; left: 16.5vw; top: 57.5vh; z-index: 6;
          width: 340px; padding: 24px 28px;
          background: rgba(243, 237, 221, 0.88);
          color: #24201C;
          border: 1px solid rgba(36, 32, 28, 0.20);
          box-shadow: 0 22px 54px rgba(0, 0, 0, 0.65);
        }
        .s2-origin-t {
          font-family: "IM Fell Double Pica", Georgia, serif; font-style: italic;
          font-size: 24px; margin: 0 0 10px; color: #24201C;
        }
        .s2-origin-p {
          margin: 0; font-family: "Libre Caslon Text", Georgia, serif;
          font-size: 15.5px; line-height: 1.56; color: #3D362E;
        }
        .s2-origin-hl {
          background: rgba(224, 169, 46, 0.44); color: #24201C; padding: 1px 2px;
        }

        /* Real Alexandria graph reading card (.gc on --leaf) shown when you touch your star in the sky */
        .s2-card {
          position: absolute; left: 67.8vw; top: 31.5vh; z-index: 7;
          width: 440px; padding: 28px 32px;
          background: rgba(28, 21, 18, 0.94);
          color: #E2D3BA;
          border: 1px solid rgba(226, 186, 126, 0.42);
          box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
        }
        .s2-card-book {
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 16.5px; color: #E9A36B; margin-bottom: 12px;
        }
        .s2-card-quote {
          margin: 0 0 20px;
          font-family: "Libre Caslon Text", Georgia, serif;
          font-size: 18px; line-height: 1.58; color: #F0E4CE;
        }
        .s2-card-act {
          display: flex; justify-content: space-between; align-items: baseline;
          font-family: "Alegreya", Georgia, serif; font-size: 16.5px;
        }
        .s2-back {
          color: #E9A36B; font-style: italic;
          border-bottom: 1px solid rgba(233, 163, 107, 0.65); padding-bottom: 2px;
        }
        .s2-go {
          color: #ECE0C8;
          border-bottom: 1px solid rgba(236, 224, 200, 0.45); padding-bottom: 2px;
        }
      `,
      body: `
        <canvas id="c-s2" class="full"></canvas>
        <div class="s2-origin">
          <div class="s2-origin-t">Loomings</div>
          <p class="s2-origin-p">Call me Ishmael. <mark class="s2-origin-hl">Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.</mark></p>
        </div>
        <aside class="s2-card">
          <div class="s2-card-book">Moby-Dick · Loomings</div>
          <p class="s2-card-quote">“Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.”</p>
          <div class="s2-card-act">
            <button class="s2-back" type="button">Back to the sentence</button>
            <button class="s2-go" type="button">Write beside it</button>
          </div>
        </aside>
        <div class="st-foot">
          <span class="st-say">Your mark takes its place in the sky — touch it and you are back at the sentence.</span>
          <button class="st-pass" type="button">Skip</button>
        </div>
      `,
      draws: [{ id: 'c-s2', w: 1920, h: 1080, fn: 's2-sky' }],
    }),
  },

  // Station 3: Beam falls on an empty sheet; you write a line, and the mark from before waits beside it ready to quote
  {
    name: 'pharos-s3-write',
    build: () => pageShell({
      theme: 'mordant',
      light: 'day',
      css: `
        .s3-sheet {
          position: relative; z-index: 6;
          width: min(1080px, 68vw); margin: 11.5vh auto 0;
          padding: 58px 68px 70px;
          background: rgba(243, 237, 221, 0.97);
          color: #24201C;
          border: 1px solid rgba(36, 32, 28, 0.16);
          box-shadow:
            inset 1px 1px 0 rgba(255, 255, 255, 0.56),
            0 0 92px rgba(244, 196, 116, 0.22),
            0 32px 84px rgba(0, 0, 0, 0.62);
        }
        .s3-grid {
          display: grid; grid-template-columns: minmax(0, 1fr) 292px; gap: 60px; align-items: start;
        }
        .s3-day {
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 17.5px; color: #6E5E4C; margin-bottom: 24px;
        }
        .s3-line {
          margin: 0;
          font-family: "Alegreya", Georgia, serif;
          font-size: 25px; line-height: 1.68; color: #24201C;
          min-height: 240px;
        }
        .s3-caret {
          display: inline-block; width: 2.5px; height: 29px; margin-left: 3px;
          vertical-align: -5px; background: #A93E19;
        }
        .s3-mark {
          margin-top: 38px; padding-left: 22px; position: relative;
          border-left: 2px solid rgba(169, 62, 25, 0.45);
        }
        .s3-mark-from {
          font-family: "Alegreya", Georgia, serif; font-style: italic;
          font-size: 16px; color: #6E5E4C; margin-bottom: 10px;
        }
        .s3-mark-q {
          margin: 0 0 14px;
          font-family: "Libre Caslon Text", Georgia, serif;
          font-size: 16.5px; line-height: 1.56; color: #3B2C20;
        }
        .s3-quote-btn {
          font-family: "Alegreya", Georgia, serif; font-style: italic; font-size: 17px;
          color: #A93E19; border-bottom: 1.5px solid #A93E19; padding-bottom: 2px;
        }
      `,
      body: `
        <canvas id="c-s3" class="full"></canvas>
        <article class="s3-sheet">
          <div class="s3-grid">
            <div>
              <div class="s3-day">A new page</div>
              <p class="s3-line"><span class="s3-caret" aria-hidden="true"></span></p>
            </div>
            <aside class="s3-mark">
              <div class="s3-mark-from">Moby-Dick · Loomings</div>
              <p class="s3-mark-q">“Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.”</p>
              <button class="s3-quote-btn" type="button">Quote into your page</button>
            </aside>
          </div>
        </article>
        <div class="st-foot">
          <span class="st-say">Write a line — what you marked waits beside it, ready to be quoted.</span>
          <button class="st-pass" type="button">Continue</button>
        </div>
      `,
      draws: [{ id: 'c-s3', w: 1920, h: 1080, fn: 's3-write' }],
    }),
  },
];

export async function capturePharosV3({ page, shot }) {
  for (const still of pharosV3Stills) {
    const { html, draws } = still.build();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.ready,
        document.fonts.load('italic 400 108px "IM Fell Double Pica"'),
        document.fonts.load('400 20px "Libre Caslon Text"'),
        document.fonts.load('italic 400 20px "Alegreya"'),
      ]).catch(() => {});
    });
    if (draws.length) {
      await page.evaluate(runPharosV3Draws, draws);
    }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await shot(still.name);
  }
}
