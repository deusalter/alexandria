# Progress record — Direction 07 — commentary rings

A factual record of the work a previous designer completed on this assignment before a staffing change. It lists files, commands and screenshots only. Their design intent is written down in their own documents in the assignment folder (DESIGN.md / NOTES.md / README.md) and in the code itself — read those for the *why*; use this record for the *what* and the *where they stopped*.

- **Worked:** about 48 minutes; 87 actions; 12 files written or edited; 17 screenshots inspected.

## Files written or edited, in order (final versions are on disk)

| File | Writes | Edits | Last touched |
|---|---:|---:|---|
| `design/directions/07-gloss/DESIGN.md` | 1 | 0 | 05:29:39 |
| `design/directions/07-gloss/js/hyph.js` | 1 | 0 | 05:32:55 |
| `design/directions/07-gloss/js/set.js` | 1 | 1 | 05:35:19 |
| `design/directions/07-gloss/index.html` | 1 | 0 | 05:35:27 |
| `design/directions/07-gloss/style.css` | 1 | 0 | 05:36:29 |
| `design/directions/07-gloss/js/app.js` | 1 | 0 | 05:38:12 |
| `design/directions/07-gloss/js/page.js` | 1 | 0 | 05:39:34 |
| `design/directions/07-gloss/js/reader.js` | 1 | 0 | 05:41:57 |
| `design/directions/07-gloss/js/summon.js` | 1 | 0 | 05:43:00 |
| `design/directions/07-gloss/js/library.js` | 1 | 0 | 05:58:57 |
| `design/directions/07-gloss/js/discovery.js` | 1 | 0 | 06:02:03 |
| `design/directions/07-gloss/js/agents.js` | 1 | 0 | 06:05:24 |

## Where the work stopped — last 14 actions

- [06:02:41] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e11.mjs" <<'EOF' import fs from 'fs'; let p='js/app.js', s=fs.readFileSync(p,'utf8'); s=s.replace("const tx = A.entry(id).parent; const w = A.get(tx.workId);","const tx = A.get(id.split(':')[0]); const w = A.get(tx.workId);"); s=s.replace("return w.short + ' ' + tx.short.replace('ch. ', '') + (n.startsWith('fn') ? ', note' : ' ¶' + n … [+378 chars]`
  ```
  ch. 42|Chapter 42 ; 274b–277a|274b–277a ; bk. X|Book X, viii–xvii ; ch. V|Chapter V ; Inferno I|Canto I ; Circles|Essay X
  [shot] design/directions/07-gloss/shots/_w/d1.png
  [eval] "#discovery/d-17"
  [shot] design/directions/07-gloss/shots/_w/d2.png
  [eval] "#discovery/d-05"
  [shot] design/directions/07-gloss/shots/_w/d3.png
  ```
- [06:02:55] LOOKED AT `design/directions/07-gloss/shots/_w/d1.png`
- [06:03:03] LOOKED AT `design/directions/07-gloss/shots/_w/d2.png`
- [06:03:03] LOOKED AT `design/directions/07-gloss/shots/_w/d3.png`
- [06:03:16] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e12.mjs" <<'EOF' import fs from 'fs'; let p='js/discovery.js', s=fs.readFileSync(p,'utf8'); s=s.replace("Object.assign(col.style, { left: x + 'px', top: (bodyY - headY) + 'px', width: cw + 'px', height: bodyH + 'px' });","Object.assign(col.style, { left: (x - U(10)) + 'px', top: (bodyY - headY) + 'px', width: (cw + U(20)) + 'px', hei … [+896 chars]`
  ```
  142:      const inner = el('div', 'arc-in');
  ```
- [06:03:44] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{let o=''; const r=A.get('cl-r-01'); o+=Object.keys(r)+' '+JSON.stringify(r.sources||r.refs||'').slice(0,300)+'\n'; const st={}; const keys={}; A.agents.forEach(ag=>{for(const k in ag.memory) ag.memory[k].forEach(it=>{Object.keys(it).forEach(q=>{keys[k+'.'+q]=(keys[k+'.'+q]||0)+1}); if(it.status) st[it.status]=(st[it.status]||0)+1;})}); o+=JSON. … [+276 chars]`
  ```
  id,question,date,summary,findings,sources,agent,kind [{"title":"The Rime of the Ancient Mariner (1834 text with the gloss of 1817)","author":"S. T. Coleridge","year":1817,"ref":"w-ancient-mariner"},{"title":"Marginalia: Readers Writing in Books","author":"H. J. Jackson","year":2001,"ref":"w-marginalia"},{"title":"The Footnote: A Curious History","auth
  {"understanding.id":29,"understanding.title":29,"understanding.text":29,"understanding.updated":29,"understanding.revisions":29,"understanding.agent":29,"understanding.kind":29,"interpretations.id":34,"interpretations.target":34,"interpretations.title":34,"interpretations.text":34,"interpretations.date":34,"interpretations.confidence":34,"interpretations.agent":34,"interpretations.kind":34,"hypotheses.id":27,"hypotheses.claim":27,"hypotheses.confidence":27,"hypotheses.status":27,"hypotheses.created":27,"hypotheses.evidence":27,"hypotheses.h … [+2242 chars]
  ```
- [06:05:24] WRITE `design/directions/07-gloss/js/agents.js` (18037 chars)
- [06:05:54] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat >> style.css <<'EOF' /* ── a glossator's memory ── */ .wt1 { font-weight: 250; } .wt2 { font-weight: 330; } .wt3 { font-weight: 400; } .wt4 { font-weight: 480; } .wt5 { font-weight: 570; } .wt6 { font-weight: 670; } .f-cx .wt1, .f-cx .wt2, .f-cxtx .wt1, .f-cxtx .wt2 { font-weight: 300; } .f-cx .wt3, .f-cx .wt4, .f-cxtx .wt3, .f-cxtx .wt4 { fo … [+3367 chars]`
  ```
  [shot] design/directions/07-gloss/shots/_w/a1.png
  [eval] "#agent-memory/codex/cx-h-02"
  [shot] design/directions/07-gloss/shots/_w/a2.png
  [eval] "#agent-memory/claude/cl-h-03"
  [shot] design/directions/07-gloss/shots/_w/a3.png
  [eval] "#agent-memory/antigravity"
  [shot] design/directions/07-gloss/shots/_w/a4.png
  [eval] "#agent-memory/claude/cl-i-02"
  [shot] design/directions/07-gloss/shots/_w/a5.png
  ```
- [06:06:06] LOOKED AT `design/directions/07-gloss/shots/_w/a1.png`
- [06:06:07] LOOKED AT `design/directions/07-gloss/shots/_w/a2.png`

## Chronological action log

- [05:17:54] read `design/DIRECTION-BRIEF.md`
- [05:17:55] RUN `cd /c/Users/abhin/.t3/projects/alexandria && ls -la && ls -R design | head -200 && cat package.json && cat .gitignore`
  ```
  total 34
  drwxr-xr-x 1 abhin 197609    0 Dec 14 19:39 .
  drwxr-xr-x 1 abhin 197609    0 Dec 14 19:52 ..
  drwxr-xr-x 1 abhin 197609    0 Dec 14 21:16 .git
  -rw-r--r-- 1 abhin 197609   40 Dec 14 19:39 .gitignore
  -rw-r--r-- 1 abhin 197609  113 Dec 14 19:34 README.md
  drwxr-xr-x 1 abhin 197609    0 Dec 14 19:34 assets
  drwxr-xr-x 1 abhin 197609    0 Dec 14 21:16 design
  drwxr-xr-x 1 abhin 197609    0 Dec 14 19:39 node_modules
  -rw-r--r-- 1 abhin 197609 4790 Dec 14 19:39 package-lock.json
  -rw-r--r-- 1 abhin 197609  610 Dec 14 19:39 package.json
  design:
  BRIEF.md
  DIRECTION-BRIEF.md
  directions
  docs
  graphs
  mockups
  research
  reviews
  shared
  studies
  tools
  
  design/directions:
  
  design/docs:
  
  design/graphs:
  
  design/mockups:
  _probe
  
  design/mockups/_probe:
  codex-probe.png
  
  design/research:
  01-nous-and-computational-texture.md
  02-historical-sources.md
  03-additional-influences.md
  04-graph-rendering.md
  _scratch
  
  des … [+2903 chars]
  ```
- [05:17:57] read `design/BRIEF.md`
- [05:17:58] read `design/shared/CORPUS.md`
- [05:17:59] read `design/shared/fonts/README.md`
- [05:18:01] RUN `cd /c/Users/abhin/.t3/projects/alexandria && wc -l design/research/*.md design/shared/vendor/README.md && grep -n '^#' design/research/03-additional-influences.md && ls design/tools design/shared/vendor design/studies design/studies/typography | head -80`
  ```
  717 design/research/01-nous-and-computational-texture.md
     294 design/research/02-historical-sources.md
     546 design/research/03-additional-influences.md
    1181 design/research/04-graph-rendering.md
      14 design/shared/vendor/README.md
    2752 total
  1:# 03 — Additional Influences: the things nobody listed
  13:## 1. The catalogue
  15:### I. Marks in the margin
  25:### II. How manuscripts grow
  39:### III. Furniture and architecture of memory
  55:### IV. Dark grounds, scrolls and non-codex forms
  73:### V. Diagrams of relation
  89:### VI. Notation, colour and trace
  101:### VII. Editorial heresies
  111:### VIII. Software heresies and diegetic interfaces
  141:## 2. Ten seed territories
  145:### 1. Night Vellum
  153:### 2. The Iceberg Page
  161:### 3. Herbarium
  169:### 4. Swell Chart
  177:### 5. Strata
  185:### 6. Hinged Planes
  193:### 7. The Score
  201:### 8. The Pressroom
  209:### 9. The Instrument
  217:# … [+1444 chars]
  ```
- [05:18:02] read `design/research/03-additional-influences.md`
- [05:18:03] RUN `cd /c/Users/abhin/.t3/projects/alexandria && cat design/shared/vendor/README.md && node design/tools/shot.mjs 2>&1 | head -80`
  ```
  # Vendored libraries (no network at runtime)
  
  | File | What | Import |
  |---|---|---|
  | `three.module.js` (+ `three.core.js`) | three.js WebGL build (ESM) | `import * as THREE from '/design/shared/vendor/three.module.js'` |
  | `three.webgpu.js`, `three.tsl.js` | three.js WebGPU / TSL build | ESM |
  | `three-addons/` | three examples/jsm: controls, postprocessing, shaders, lines, utils, math | ESM — needs an import map mapping `three` → `/design/shared/vendor/three.module.js` |
  | `regl.min.js` | regl (functional WebGL) | classic `<script>` → `createREGL` |
  | `ogl/` | OGL minimal WebGL library (ESM source) | `import { Renderer } from '/design/shared/vendor/ogl/index.js'` |
  | `d3-force.min.js` + `d3-quadtree.min.js` + `d3-dispatch.min.js` + `d3-timer.min.js` | d3-force layout (UMD, global `d3`) | classic `<script>` in that dependency order (dispatch, quadtree, timer, force) |
  | `d3-delaunay.mi … [+2181 chars]
  ```
- [05:18:08] RUN `cd /c/Users/abhin/.t3/projects/alexandria && cat > "$TEMP/peek.mjs" <<'EOF' import fs from 'fs'; import vm from 'vm'; const src = fs.readFileSync('design/shared/corpus.all.js','utf8'); const ctx = {window:{}, console}; ctx.window.window = ctx.window; vm.createContext(ctx); vm.runInContext(src, ctx); const A = ctx.window.ALEXANDRIA; globalThis.A = A; const arg = process.argv[2]; console.log(eval(arg)); EOF node "$TEMP … [+152 chars]`
  ```
  ["meta","motifs","works","texts","manuscripts","annotations","memories","agents","summons","discoveries"]
  {
   "book": {
    "label": "The book",
    "note": "Words of a published author, from the library."
   },
   "human": {
    "label": "Ines Varley",
    "note": "Her own words: manuscripts, annotations, journals, letters, her side of conversations. Never rewritten."
   },
   "claude": {
    "label": "Claude Code",
    "note": "Agent memory and responses, @claude."
   },
   "codex": {
    "label": "Codex",
    "note": "Agent memory and responses, @codex."
   },
   "antigravity": {
    "label": "Antigravity",
    "note": "Agent memory and responses, @antigravity."
   },
   "correspondent": {
    "label": "A correspondent",
    "note": "Words of a friend, editor or relative preserved inside human memory (letters received, the other side of an email)."
   }
  }
  {
   "id": "ines",
   "name": "Ines Varley",
   "fullName": "Ines Mariña Varley",
   … [+2424 chars]
  ```
- [05:18:11] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{const t=A.get('t-moby-dick-42'); let o=''; o+=JSON.stringify({...t,blocks:undefined,footnotes:undefined})+'\n'; t.blocks.forEach(b=>o+=b.id+' '+b.type+' len='+b.text.length+' em='+JSON.stringify(b.em||null)+' fn='+JSON.stringify(b.fn||null)+' :: '+b.text.slice(0,90)+'\n'); o+=JSON.stringify(t.footnotes,null,1).slice(0,3000); return o})()"`
  ```
  {"id":"t-moby-dick-42","workId":"w-moby-dick","title":"The Whiteness of the Whale","label":"Chapter 42","short":"ch. 42","form":"prose","author":"Herman Melville","translator":null,"source":{"name":"Project Gutenberg","ebook":2701,"url":"https://www.gutenberg.org/ebooks/2701"},"words":3601,"blockCount":26,"paragraphs":26,"speeches":0,"stanzas":0,"lines":0}
  t-moby-dick-42:1 para len=103 em=null fn=null :: What the white whale was to Ahab, has been hinted; what, at times, he was to me, as yet re
  t-moby-dick-42:2 para len=603 em=null fn=null :: Aside from those more obvious considerations touching Moby Dick, which could not but occas
  t-moby-dick-42:3 para len=2764 em=null fn=null :: Though in many natural objects, whiteness refiningly enhances beauty, as if imparting some
  t-moby-dick-42:4 para len=627 em=null fn=["t-moby-dick-42:fn1"] :: This elusive quality it is, which causes the thought  … [+6156 chars]
  ```
- [05:18:13] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "A.annotationsOn('t-moby-dick-42').map(a=>[a.id,a.date,a.kind,a.target,a.start,a.end,JSON.stringify(a.quote.slice(0,70)),'NOTE:',a.note,'LINKS:',a.links.join(',')].join(' ')).join('\n')"`
  ```
  a-001 2011-01-23 highlight t-moby-dick-42:2 394 462 "It was the whiteness of the whale that above all things appalled me." NOTE: Start here. Everything else in the book is weather. LINKS: 
  a-002 2011-01-23 note t-moby-dick-42:2 540 602 "explain myself I must, else all these chapters might be naught" NOTE: The whole novel hangs from a chapter he admits he may not be able to write. Good. LINKS: 
  a-003 2011-01-23 highlight t-moby-dick-42:3 2609 2679 "there yet lurks an elusive something in the innermost idea of this hue" NOTE: One sentence, most of a page. He lists everything white is good for, brides, ermine, the Passion, and then takes the plank away. LINKS: 
  a-017 2011-01-23 highlight t-moby-dick-42:26 407 440 "a dumb blankness, full of meaning" NOTE:  LINKS: 
  a-016 2011-02-06 question t-moby-dick-42:24 237 280 "the invisible spheres were formed in fright" NOTE: Does he believe this, or  … [+3678 chars]
  ```
- [05:18:16] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "A.summons.map(s=>[s.id,s.date,s.surface,s.agent,s.anchor.ref,JSON.stringify(s.anchor.quote.slice(0,60)),'PROMPT:',s.prompt,'FU:',s.followups.length].join(' ')).join('\n') + '\n\n' + JSON.stringify(A.get('s-01'),null,1) + '\n\n' + JSON.stringify(A.get('s-10'),null,1)"`
  ```
  s-01 2025-03-19 reader claude t-moby-dick-42:fn1 "With reference to the Polar bear, it may possibly be urged b" PROMPT: @claude why does Ishmael need the footnote about the polar bear? FU: 2
  s-02 2026-07-19 studio codex ms-unlit/17 "In the returns that went up to the Board they were described" PROMPT: @codex where else have I used the word “unlit”? FU: 2
  s-03 2026-10-19 note antigravity h-2014-12-28 "the salt is what it *is* now" PROMPT: @antigravity what did salt mean to medieval cartographers? FU: 2
  s-04 2025-04-08 reader claude t-phaedrus-274:9 "they will trust to the external written characters and not r" PROMPT: @claude is Thamus right about my notebooks? FU: 0
  s-05 2026-04-17 studio codex ms-datum/03 "the back sights minus the fore sights must equal the rises m" PROMPT: @codex is this right? and is it how he would have said it FU: 1
  s-06 2025-06-15 reader antigravity t-confessions- … [+6419 chars]
  ```
- [05:18:21] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{const c=A.get('ms-unlit/07'); let o=JSON.stringify({...c,text:undefined},null,1)+'\n'; c.text.forEach((p,i)=>o+=i+' ['+p.length+'] '+p.slice(0,160)+'\n'); o+='\n'+JSON.stringify(A.get('s-07'),null,1)+'\n'+JSON.stringify(A.get('d-01'),null,1); const m=A.get('ms-unlit'); o+='\n'+JSON.stringify({...m,chapters:m.chapters.map(c=>[c.id,c.title,c.part … [+117 chars]`
  ```
  {
   "id": "ms-unlit/07",
   "n": 7,
   "title": "The White on the Sheet",
   "part": 1,
   "words": 1678,
   "status": "revised",
   "lastEdited": "2026-06-02",
   "summary": "Garrow, alone with the fair sheet, is ordered to sketch the unobserved west side by eye. He rules the border instead.",
   "formerTitle": "The Blank on the Sheet",
   "manuscriptId": "ms-unlit",
   "hasFullText": true,
   "motifs": [
    "m-blank",
    "m-whiteness",
    "m-map-lie",
    "m-doubt",
    "m-surveying",
    "m-circle",
    "m-fathers",
    "m-silence"
   ]
  }
  0 [641] The paper had come from Maidstone in a tin tube, and since Oban it had lived under the bunk with the spare lead-lines, where the damp could reach it least. Doub
  1 [439] By the second week of July the east side of Trosay was in ink. It ran down the right of the sheet from the Rubha in the north to the two skerries off the landin
  2 [335] The rest was pencil, and west of the ridge t … [+13341 chars]
  ```
- [05:18:25] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{let o=JSON.stringify(A.get('h-2019-03-17'),null,1).slice(0,3200)+'\n'; o+=A.memories.map(m=>m.id+'|'+m.kind+'|'+m.title+'|'+m.words+'|'+(m.with||'')+'|'+m.voice).join('\n')+'\n'; const cx=A.agent('codex'); o+=JSON.stringify({...cx,memory:undefined},null,1)+'\n'; o+=JSON.stringify(A.get('cx-h-02'),null,1)+'\n'+JSON.stringify(A.get('cx-u-01'),nul … [+118 chars]`
  ```
  {
   "id": "h-2019-03-17",
   "date": "2019-03-17",
   "kind": "journal",
   "title": "Snow-blind (dictated)",
   "text": [
    "Dictating this. Eyes shut, flannel, bunk. Kirsty says it will pass by Tuesday and that she told me so, both of which I accept.",
    "What I want to get down before it goes. On the plateau between about eleven and two there was no horizon. Snow and sky were one surface. I could not tell whether the ground in front of me went up or down until my foot found out. Kirsty walked ahead on a bearing and I watched her back, and when she got more than thirty yards off she didn’t get smaller, she just hung there, a dark mark with nothing behind it to say how far. Like a figure on a chart. A sounding. One number in the middle of the white telling you that somebody has been here and this is all they brought back.",
    "It did not feel empty. That’s the thing. It felt like too much. As if … [+10929 chars]
  ```
- [05:28:10] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node -e " const j=JSON.parse(require('fs').readFileSync('design/shared/fonts/fonts.json','utf8')); const fams=j.families||j; const want=['Source Serif 4','Alegreya','IBM Plex Sans','IBM Plex Mono','JetBrains Mono','Martian Mono','Commit Mono','Bricolage Grotesque','Literata','Noto Sans Symbols 2','Noto Sans Symbols','Junicode','Xanh Mono','Archivo','Space Grotesk']; consol … [+466 chars]`
  ```
  [
    'name',       'generated',
    'root',       'stylesheet',
    'totalBytes', 'counts',
    'categories', 'pairings',
    'families'
  ]
  {"n":"\"Source Serif 4\"","axes":{"wght":{"min":200,"default":400,"max":900,"name":"Weight"},"opsz":{"min":8,"default":20,"max":60,"name":"Optical Size"}},"weights":[200,300,400,500,600,700,800,900],"italics":true,"features":{"notable":["c2sc","case","dnom","frac","kern","liga","lnum","locl","numr","onum","ordn","pnum","sinf","smcp","ss01","ss02","ss03","subs","sups","tnum","zero"],"all":["aalt","c2sc","case","ccmp","dnom","frac","kern","liga","lnum","locl","numr","onum","ordn","pnum","sinf","smcp","ss01","ss02","ss03","subs","sups","tnum","zero"]},"metrics":{"unitsPerEm":1000,"xHeight":0.475,"capHeight":0.67,"ascender":1.036,"descender":-0.335}}
  {"n":"\"Literata\"","axes":{"opsz":{"min":7,"default":12,"max":72,"name":"Optical size"},"wght":{"min":200,"default … [+10883 chars]
  ```
- [05:28:15] RUN `SP="/c/Users/abhin/AppData/Local/Temp/claude/a4d247073725eae4/dd450311-611a-44ec-8f46-83936d757a4e/scratchpad"; mkdir -p "$SP/hy" && cd "$SP/hy" && npm init -y >/dev/null 2>&1 && npm install hyphenation.en-us hyphenation.en-gb 2>&1 | tail -3; ls node_modules; ls node_modules/hyphenation.en-us; head -c 600 node_modules/hyphenation.en-us/lib/en-us.js 2>/dev/null; cat node_modules/hyphenation.en-us/package.json | head - … [+2 chars]`
  ```
  added 3 packages, and audited 4 packages in 1s
  
  found 0 vulnerabilities
  hyphenation.en-gb
  hyphenation.en-us
  hypher
  lib
  package.json
  // The en-US hyphenation patterns are retrieved from
  // http://tug_org/svn/texhyphen/trunk/collaboration/repository/hyphenator/
  module.exports = {
  	'id': ['en-us', 'en'],
  	'leftmin': 2,
  	'rightmin': 3,
  	'patterns': {
  		3 : "x1qei2e1je1f1to2tlou2w3c1tue1q4tvtw41tyo1q4tz4tcd2yd1wd1v1du1ta4eu1pas4y1droo2d1psw24sv1dod1m1fad1j1su4fdo2n4fh1fi4fm4fn1fopd42ft3fu1fy1ga2sss1ru5jd5cd1bg3bgd44uk2ok1cyo5jgl2g1m4pf4pg1gog3p1gr1soc1qgs2oi2g3w1gysk21coc5nh1bck1h1fh1h4hk1zo1ci4zms2hh1w2ch5zl2idc3c2us2igi3hi3j4ik1cab1vsa22btr1w4bp2io2ipu3u4irbk4b1j1va2ze2bf4oar1p4nz4zbi1u2iv4iy5ja1jeza1y1wk1bk3fkh4k1ikk4k1lk1mk{
      "name": "hyphenation.en-us",
      "description": "Hyphenation language pattern file (en-us) for Hypher", 
      "version": "0.2.1",
      "keywords": ["hypher", "hyphe … [+240 chars]
  ```
- [05:28:24] RUN `SP="/c/Users/abhin/AppData/Local/Temp/claude/a4d247073725eae4/dd450311-611a-44ec-8f46-83936d757a4e/scratchpad"; cd "$SP/hy" && wc -c node_modules/hyphenation.en-us/lib/en-us.js node_modules/hyphenation.en-gb/lib/en-gb.js && node -e " const p=require('hyphenation.en-us'); console.log(Object.keys(p), Object.keys(p.patterns), (p.exceptions||'').slice(0,300)); const g=require('hyphenation.en-gb'); console.log(Object.keys … [+189 chars]`
  ```
  26876 node_modules/hyphenation.en-us/lib/en-us.js
  46526 node_modules/hyphenation.en-gb/lib/en-gb.js
  73402 total
  [ 'id', 'leftmin', 'rightmin', 'patterns' ] [
    '3',  '4',  '5',
    '6',  '7',  '8',
    '9',  '10', '11',
    '12'
  ] 
  [ 'id', 'leftmin', 'rightmin', 'patterns' ] [
    '3', '4', '5',
    '6', '7', '8',
    '9'
  ] 2 3 
  lib
  package.json
  ```
- [05:28:32] RUN `SP="/c/Users/abhin/AppData/Local/Temp/claude/a4d247073725eae4/dd450311-611a-44ec-8f46-83936d757a4e/scratchpad"; D=/c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss; mkdir -p $D/js $D/vendor $D/shots && cd "$SP/hy" && node -e " const p=require('hyphenation.en-us'); const out='// English (US) hyphenation patterns — Liang/TeX hyph-en-us, via the npm package hyphenation.en-us (Bram Stein; patterns from tu … [+372 chars]`
  ```
  total 28
  drwxr-xr-x 1 abhin 197609     0 Dec 14 21:28 .
  drwxr-xr-x 1 abhin 197609     0 Dec 14 21:28 ..
  -rw-r--r-- 1 abhin 197609 26968 Dec 14 21:28 hyph-en-us.js
  ```
- [05:28:37] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{let o=''; const t=A.get('t-moby-dick-42'); const ids=[...t.blocks.map(b=>b.id),...t.footnotes.map(f=>f.id),t.id,'w-moby-dick']; for(const id of ids){const bl=A.backlinks(id).filter(x=>!/^a-/.test(x.from)); if(bl.length) o+=id+' <- '+bl.map(x=>x.from+'('+x.rel+')').join(', ')+'\n';} o+='\nINTERP on moby:\n'; for(const ag of A.agents){ for(const  … [+254 chars]`
  ```
  t-moby-dick-42:3 <- cx-i-01(reads)
  t-moby-dick-42:4 <- t-moby-dick-42:fn1(host)
  t-moby-dick-42:5 <- t-moby-dick-42:fn2(host)
  t-moby-dick-42:10 <- d-18(node)
  t-moby-dick-42:18 <- ag-i-02(reads), ag-h-06(evidence), d-28(node), d-29(node)
  t-moby-dick-42:19 <- h-2019-03-17(link), d-16(node)
  t-moby-dick-42:26 <- h-2011-01-23(link), h-2019-03-17(link), h-2021-02-14(link), h-2025-04-02(link), h-2025-04-20(link), cl-i-02(reads), ag-i-01(reads), ag-h-01(evidence), s-01(crossref), d-01(node)
  t-moby-dick-42:fn1 <- t-moby-dick-42:4(footnote), h-2024-08-08(link), cl-i-01(reads), cx-h-09(evidence-against), s-01(anchor), s-01(crossref), d-06(node)
  t-moby-dick-42:fn2 <- t-moby-dick-42:5(footnote), h-2024-08-08(link)
  t-moby-dick-42 <- w-moby-dick(text), t-moby-dick-42:1(text), t-moby-dick-42:2(text), t-moby-dick-42:3(text), t-moby-dick-42:4(text), t-moby-dick-42:5(text), t-moby-dick-42:6(text), t-moby-di … [+4592 chars]
  ```
- [05:29:39] WRITE `design/directions/07-gloss/DESIGN.md` (14260 chars)
- [05:32:55] WRITE `design/directions/07-gloss/js/hyph.js` (2651 chars)
- [05:34:05] WRITE `design/directions/07-gloss/js/set.js` (16463 chars)
- [05:35:19] EDIT `design/directions/07-gloss/js/set.js`: ` if (L > widthAt(line) && lastOk >= 0) { out.push({ b: lastOk, start, r: 0 }) … [+113 chars]` → ` if (L > widthAt(line) && !(forced && lastOk < 0)) { const at = lastOk >= 0 ? lastOk : b; out.push({ b: at, start, r: 0 … [+112 chars]`
- [05:35:21] RUN `cd /c/Users/abhin/.t3/projects/alexandria && sed -n 1,80p design/tools/shot.mjs | head -5; grep -n "steps\|eval\|waitFor" design/tools/shot.mjs | head -40; ls design/studies/typography/shots | head; ls design/directions/`
  ```
  #!/usr/bin/env node
  // shot.mjs — screenshot / interaction / video / fps capture for Alexandria prototypes.
  // Spins up its own ephemeral static server on the repo root and drives GPU-accelerated headless Edge.
  //
  //   node design/tools/shot.mjs <page> <out.png> [options]
  8://   <out>    PNG path (relative to cwd). Use "-" to skip the final screenshot (when steps take their own).
  16://   --steps '<json>'       JSON array of steps, or a path to a .json file containing one (see below)
  18://   --duration 6000        with --video and no steps: how long to record (ms)
  25://   {"type":"text","into":"css"}  {"key":"Escape"}  {"wait":500}  {"waitFor":"css"}
  26://   {"eval":"js expression"}  (result is printed)   {"goto":"path-or-url"}
  52:let steps = [];
  53:if (flags.steps) {
  54:  const raw = flags.steps.trim().startsWith('[') ? flags.steps : fs.readFileSync(flags.steps, 'utf8');
  55:  steps = JSO … [+1216 chars]
  ```
- [05:35:27] WRITE `design/directions/07-gloss/index.html` (1431 chars)
- [05:36:29] WRITE `design/directions/07-gloss/style.css` (13746 chars)
- [05:38:12] WRITE `design/directions/07-gloss/js/app.js` (20177 chars)
- [05:39:34] WRITE `design/directions/07-gloss/js/page.js` (5668 chars)
- [05:41:57] WRITE `design/directions/07-gloss/js/reader.js` (28153 chars)
- [05:43:00] WRITE `design/directions/07-gloss/js/summon.js` (7508 chars)
- [05:43:26] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && python - <<'EOF' import re,io p='js/reader.js' s=open(p,encoding='utf-8').read() a=s.index(" // ring I — her hand, beside the lines it speaks to") b=s.index(" // ring III — apparatus: section numbers in the gutter, sources along the foot") new = r''' S.ctx = { isl, keyOf, anchorFor, blocksHere, mid: g.islX + g.islW / 2 }; stage.appendChild(el('di … [+5034 chars]`
  ```
  Python was not found; run without arguments to install from the Microsoft Store, or disable this shortcut from Settings > Apps > Advanced app settings > App execution aliases.
  321:      S.anns.filter(a => a.target === bid && leafHasAnn(a)).forEach(a => (a.links || []).forEach(l => add(l)));
  366:  function leafHasAnn(a) { return !!stage.querySelector('.island [data-ann~="' + a.id + '"]'); }
  ```
- [05:43:51] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/refac.mjs" <<'EOF' import fs from 'fs'; const p='js/reader.js'; let s=fs.readFileSync(p,'utf8'); const a=s.indexOf(" // ring I — her hand, beside the lines it speaks to"); const b=s.indexOf(" // ring III — apparatus: section numbers in the gutter, sources along the foot"); const mid = ` S.ctx = { isl, keyOf, anchorFor, blocksHere, mi … [+5174 chars]`
  ```
  238:    S.ctx = { isl, keyOf, anchorFor, blocksHere, mid: g.islX + g.islW / 2 };
  243:    const pars = parallels();
  257:      S.anns.filter(a => a.target === bid && leafHasAnn(a)).forEach(a => (a.links || []).forEach(l => add(l)));
  303:  function paintNotes() {
  383:  function leafHasAnn(a) { return !!stage.querySelector('.island [data-ann~="' + a.id + '"]'); }
  494:    repaintGlosses: () => paintGlosses(), repaintNotes: () => { paintNotes(); paintGlosses(); },
  ```
- [05:44:08] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e1.mjs" <<'EOF' import fs from 'fs'; let p='js/page.js', s=fs.readFileSync(p,'utf8'); const a=s.indexOf(" Page.notePara = (o) => {"), b=s.indexOf(" // ── paragraphs for ring II"); s=s.slice(0,a)+` Page.noteParas = (o) => { const runs = []; if (o.lemma) { runs.push({ t: o.lemma, c: 'lemma' }); runs.push({ t: '] ', c: 'lemma pale' });  … [+3170 chars]`
  ```
  [shot] C:\Users\abhin\AppData\Local\Temp/g1.png
  ```
- [05:44:14] LOOKED AT `C:/Users/abhin/AppData/Local/Temp/g1.png`
- [05:44:33] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node design/tools/shot.mjs "design/directions/07-gloss/index.html#reader/t-moby-dick-42/@26" "$TEMP/g2.png" --wait 2500 2>&1 | tail -5; node design/tools/shot.mjs "design/directions/07-gloss/index.html#reader/t-moby-dick-42/@fn1" "$TEMP/g3.png" --wait 2500 2>&1 | tail -5`
  ```
  [shot] C:\Users\abhin\AppData\Local\Temp/g2.png
  [shot] C:\Users\abhin\AppData\Local\Temp/g3.png
  ```
- [05:44:44] LOOKED AT `C:/Users/abhin/AppData/Local/Temp/g2.png`
- [05:44:45] LOOKED AT `C:/Users/abhin/AppData/Local/Temp/g3.png`
- [05:45:42] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e2.mjs" <<'EOF' import fs from 'fs'; let p='style.css', s=fs.readFileSync(p,'utf8'); s=s.replace(/\.an \{[^}]*\}\n\.r0 \.an \{[^}]*\}/, `.an { text-decoration: underline dotted; text-decoration-color: color-mix(in srgb, var(--h) 78%, transparent); text-decoration-thickness: .095em; text-underline-offset: .3em; text-decoration-skip-in … [+3634 chars]`
  ```
  105:      const fopts = {
  112:        const probe = Typeset.flow(it.reserve || it.paras, (k) => { const y = yy + k * lead; return { x: 0, y, w: col.widthAt ? col.widthAt(y) : col.w }; }, fopts);
  113:        const need = probe.length * lead;
  123:      const lines = Typeset.flow(it.paras, slotAt, fopts);
  ```
- [05:46:00] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e3.mjs" <<'EOF' import fs from 'fs'; let p='js/reader.js', s=fs.readFileSync(p,'utf8'); s=s.replace("here[x.agent].push({ id: x.id, cls: 'gl gl-' + v.k + (x.live ? ' live' : ''), anchorY: anchorFor(m, v.ring), gloss: x, live: !!x.live, data: { agent: x.agent }, paras });", "here[x.agent].push({ id: x.id, cls: 'gl gl-' + v.k + (x.live … [+3263 chars]`
  ```
  SyntaxError: Bad escaped character in JSON at position 13 (line 1 column 14)
      at JSON.parse (<anonymous>)
      at file:///C:/Users/abhin/.t3/projects/alexandria/design/tools/shot.mjs:55:16
      at ModuleJob.run (node:internal/modules/esm/module_job:343:25)
      at async onImport.tracePromise.__proto__ (node:internal/modules/esm/loader:681:26)
      at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:117:5)
  
  Node.js v22.23.2
  ```
- [05:46:05] RUN `cd /c/Users/abhin/.t3/projects/alexandria && mkdir -p design/directions/07-gloss/shots/_w && W=design/directions/07-gloss/shots/_w && node design/tools/shot.mjs "design/directions/07-gloss/index.html#summon" $W/g4c.png --wait 5000 --steps '[{"shot":"'$W'/g4a.png"},{"wait":16000},{"shot":"'$W'/g4b.png"},{"key":"k"},{"wait":800}]' 2>&1 | tail -8`
  ```
  [shot] design/directions/07-gloss/shots/_w/g4a.png
  [shot] design/directions/07-gloss/shots/_w/g4b.png
  [shot] design/directions/07-gloss/shots/_w/g4c.png
  ```
- [05:46:30] LOOKED AT `design/directions/07-gloss/shots/_w/g4a.png`
- [05:46:30] LOOKED AT `design/directions/07-gloss/shots/_w/g4b.png`
- [05:47:01] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e4.mjs" <<'EOF' import fs from 'fs'; let p='js/page.js', s=fs.readFileSync(p,'utf8'); s=s.replace(` for (let pass = 0; pass < 2; pass++) { const yy = y0; const probe = Typeset.flow(it.reserve || it.paras, (k) => { const y = yy + k * lead; return { x: 0, y, w: col.widthAt ? col.widthAt(y) : col.w }; }, fopts); const need = (probe.leng … [+1388 chars]`
  ```
  There were thirty-one of them, in a wine box, under the water tank. Red cloth covers gone pink at the spine, a loop for a pencil, CHARTWELL 2426 LEVEL on the front and under it in my father’s capitals OVERWICH and a year. He had put them in order. Of course he had. 1961 was at the left-hand end and 1991 at the right, and when I tilted the box they all leaned together like people on a bus.
  I took out 1974 because it was the year I was born and sat down on the boards with my back against the tank, which was warm.
  I should say that I can read almost any document for its condition. Give me a page and I will tell you what the ink is and whether it is eating the paper, where the sheet has been wet, which corner the mice had. It is what I am paid for. What I am not good at, and Dr Farrar has said so in two appraisals, is reading documents for what they say. I get interested in the foxing. So it … [+7465 chars]
  ```
- [05:48:58] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat >> js/page.js <<'EOF' // ── the composer: she writes in ring I, in her own hand, where the note will stand ── // o: { x, y, w, seed, onDone(text|null, agentId|null), lemma } Page.composer = function (host, o) { const A = App.A; const ed = App.el('div', 'composer f-hand'); ed.contentEditable = 'true'; ed.spellcheck = false; ed.style.left = o.x … [+18028 chars]`
  ```
  ok
  ```
- [05:49:33] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e5.mjs" <<'EOF' import fs from 'fs'; let p='js/studio.js', s=fs.readFileSync(p,'utf8'); let a=s.indexOf(" Page.stack(r2, here.claude, { x: g.r2LX + U(26)"), b=s.indexOf(" // ring III — the repository as an apparatus criticus"); s=s.slice(0,a)+` Page.stack(r2, here.claude, { x: g.r2LX + U(26), w: g.r2LW - U(26), top: g.islY + U(8), bo … [+4009 chars]`
  ```
  [shot] design/directions/07-gloss/shots/_w/s1.png
  ```
- [05:49:42] LOOKED AT `design/directions/07-gloss/shots/_w/s1.png`
- [05:49:58] RUN `cd /c/Users/abhin/.t3/projects/alexandria && W=design/directions/07-gloss/shots/_w && node design/tools/shot.mjs "design/directions/07-gloss/index.html#studio" - --wait 2000 --steps '[{"eval":"JSON.stringify([...document.querySelectorAll(\".nt\")].map(n=>[n.dataset.id,n.querySelectorAll(\".ln\").length,(n.querySelector(\".ln\")||{style:{}}).style.top,(n.querySelector(\".ln\")||{style:{}}).style.left]))"},{"eval":"doc … [+195 chars]`
  ```
  [eval] "[[\"h-2023-02-05\",3,\"1448px\",\"14px\"],[\"h-2025-04-20\",11,\"2280px\",\"14px\"],[\"h-2022-07-17\",10,\"2696px\",\"14px\"],[\"h-2026-06-02\",8,\"3592px\",\"14px\"],[\"h-2021-02-14\",5,\"1160px\",\"834px\"],[\"h-2026-05-09\",9,\"1960px\",\"834px\"],[\"h-2026-01-19\",9,\"2280px\",\"834px\"],[\"h-2022-11-03\",5,\"3176px\",\"834px\"],[\"h-2021-02-15\",5,\"3880px\",\"834px\"]]"
  [eval] "102 4637.59375 1"
  ```
- [05:50:16] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e6.mjs" <<'EOF' import fs from 'fs'; let p='js/studio.js', s=fs.readFileSync(p,'utf8'); s=s.replace("n.style.left = (x0 - U(44)) + 'px'; n.style.top = (p.offsetTop + U(1)) + 'px';","n.style.left = (x0 - U(44)) + 'px'; n.style.top = (S.text.offsetTop + p.offsetTop + U(1)) + 'px';"); s=s.replace("m.style.left = (x0 + g.islW + U(8) + k  … [+1770 chars]`
  ```
  [shot] design/directions/07-gloss/shots/_w/s1.png
  [shot] design/directions/07-gloss/shots/_w/s2.png
  ```
- [05:50:33] LOOKED AT `design/directions/07-gloss/shots/_w/s2.png`
- [05:51:34] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e7.mjs" <<'EOF' import fs from 'fs'; let p='js/set.js', s=fs.readFileSync(p,'utf8'); s=s.replace(" const indent = para.indent || 0;\n let lastW = 200;"," const indent = para.indent || 0, rest = para.rest || 0;\n let lastW = 200;"); s=s.replace("return (s ? s.w : lastW) - (l === 0 ? indent : 0);","return (s ? s.w : lastW) - (l === 0 ? … [+1274 chars]`
  ```
  w-snark ; Carroll, Lewis ; The Hunting of the Snark ; 1876 ; 1989-12-25 ; finished ; 1 ; 12 ; 14 ; poetry ; slim hardback ; illustrated by Henry Holiday (Macmillan, 1876; this copy a 1948 reprint) ;  ;  ; 1 ; | ; My father’s copy. He read me the Bellman’s map at bedtime and said, quite seriously, that it was the only accurate chart of the open ocean ever published.
  w-kjv ; Bible ; The Holy Bible (Authorized Version) ; 1611 ; 1992-05-17 ; reference ; 0.35 ; 0 ; 93 ; scripture ; small hardback ; Collins, clear-type, black rexine, ribbon (1990) ;  ;  ; 4 ; | ; My confirmation Bible, with my name in my mother’s librarian hand. I use it as a dictionary of salt. Job 38 is God speaking as a surveyor.
  w-tempest ; Shakespeare, William ; The Tempest ; 1611 ; 1997-09-01 ; finished ; 1 ; 5 ; 26 ; drama ; paperback ; Arden Shakespeare, Third Series, ed. Virginia Mason Vaughan and Alden T. Vaughan (19 … [+6630 chars]
  ```
- [05:53:23] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && wc -l js/*.js style.css index.html DESIGN.md && ls shots shots/_w`
  ```
  1 js/agents.js
     370 js/app.js
       2 js/boot.js
      12 js/discovery.js
       1 js/graph.js
      73 js/hyph.js
       1 js/library.js
       1 js/memory.js
     184 js/page.js
     591 js/reader.js
     403 js/set.js
     348 js/studio.js
     177 js/summon.js
     252 style.css
      44 index.html
     209 DESIGN.md
    2669 total
  shots:
  _w
  
  shots/_w:
  g4a.png
  g4b.png
  g4c.png
  s1.png
  s2.png
  ```
- [05:53:24] read `design/directions/07-gloss/js/app.js`
- [05:53:25] read `design/directions/07-gloss/js/page.js`
- [05:53:25] read `design/directions/07-gloss/style.css`
- [05:53:30] RUN `cd /c/Users/abhin/.t3/projects/alexandria && D=design/directions/07-gloss && cat > "$TEMP/t1.json" <<EOF [{"wait":22000},{"shot":"$D/shots/_w/r1.png"},{"goto":"#studio"},{"wait":1500},{"shot":"$D/shots/_w/r2.png"},{"key":"n"},{"wait":600},{"shot":"$D/shots/_w/r3.png"},{"goto":"#reader/t-moby-dick-42/@26"},{"wait":1500},{"shot":"$D/shots/_w/r4.png"}] EOF node design/tools/shot.mjs "$D/index.html#summon" - --steps "$TE … [+27 chars]`
  ```
  [shot] design/directions/07-gloss/shots/_w/r1.png
  [http 404] 
  [shot] design/directions/07-gloss/shots/_w/r2.png
  [shot] design/directions/07-gloss/shots/_w/r3.png
  [shot] design/directions/07-gloss/shots/_w/r4.png
  ```
- [05:54:03] LOOKED AT `design/directions/07-gloss/shots/_w/r1.png`
- [05:54:04] LOOKED AT `design/directions/07-gloss/shots/_w/r3.png`
- [05:54:07] RUN `cd /c/Users/abhin/.t3/projects/alexandria && grep -n "goto\|hash\|case '" design/tools/shot.mjs | head -50; sed -n 1,40p design/tools/shot.mjs`
  ```
  26://   {"eval":"js expression"}  (result is printed)   {"goto":"path-or-url"}
  108:  await page.goto(toUrl(page0), { waitUntil: 'load', timeout: 45000 });
  128:    else if (s.goto) { await page.goto(toUrl(s.goto), { waitUntil: 'load' }); await page.waitForTimeout(s.waitAfter ?? wait); }
  #!/usr/bin/env node
  // shot.mjs — screenshot / interaction / video / fps capture for Alexandria prototypes.
  // Spins up its own ephemeral static server on the repo root and drives GPU-accelerated headless Edge.
  //
  //   node design/tools/shot.mjs <page> <out.png> [options]
  //
  //   <page>   path relative to the repo root (e.g. design/directions/foo/index.html#reader) or a full URL
  //   <out>    PNG path (relative to cwd). Use "-" to skip the final screenshot (when steps take their own).
  //
  // Options
  //   --w 1600 --h 1000      viewport size (default 1600x1000)
  //   --scale 1              deviceScaleFactor ( … [+1570 chars]
  ```
- [05:54:12] RUN `cd /c/Users/abhin/.t3/projects/alexandria && D=design/directions/07-gloss && cat > "$TEMP/t1.json" <<EOF [{"wait":800},{"shot":"$D/shots/_w/r2.png"},{"key":"n"},{"wait":600},{"shot":"$D/shots/_w/r3.png"},{"eval":"location.hash='#reader/t-moby-dick-42/@26'"},{"wait":1500},{"shot":"$D/shots/_w/r4.png"}] EOF node design/tools/shot.mjs "$D/index.html#studio" - --steps "$TEMP/t1.json" 2>&1 | tail -15`
  ```
  [shot] design/directions/07-gloss/shots/_w/r2.png
  [shot] design/directions/07-gloss/shots/_w/r3.png
  [eval] "#reader/t-moby-dick-42/@26"
  [shot] design/directions/07-gloss/shots/_w/r4.png
  ```
- [05:54:19] LOOKED AT `design/directions/07-gloss/shots/_w/r2.png`
- [05:54:20] LOOKED AT `design/directions/07-gloss/shots/_w/r4.png`
- [05:54:24] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && grep -n "function \|Typeset\.\|opts\.\|o\.[a-zA-Z]* " js/set.js | head -90`
  ```
  6://   const lines = Typeset.flow(paras, slots, { base:'f-book', mode:'kp', align:'justify' });
  7://   Typeset.paint(container, lines);   Typeset.justify(container);
  13:(function () {
  19:  function keyOf(base, c) { return base + '|' + (c || ''); }
  20:  function need(pending, key, text) {
  29:  function flush(pending) {
  60:  function widthOf(key, text) { return cache.get(key).get(text); }
  61:  function invalidate() { cache.clear(); }
  66:  function tokenize(para, o, pending) {
  101:          const hp = (o.hyphenate && !explicit && !run.nohy) ? Hyph.breaks(chunk) : null;
  133:  function fillWidths(items, runs, o) {
  145:  function sums(items) {
  156:  function nextStart(items, i) {
  164:  function breakKP(items, widthAt, o, tol) {
  190:          let d = (o.linePenalty + bad) * (o.linePenalty + bad);
  221:  function breakGreedy(items, widthAt) {
  250:  function flow(paras, slots, opts) {
  273:      if … [+431 chars]
  ```
- [05:54:26] read `design/directions/07-gloss/js/set.js`
- [05:54:29] read `design/directions/07-gloss/js/reader.js`
- [05:54:37] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{const j=(x,n)=>JSON.stringify(x).slice(0,n||900); let o=''; o+='D01 '+j(A.get('d-01'),3500)+'\n\n'; const m=A.get('h-2019-03-17'); o+='MEM '+j(m,1500)+'\n\n'; const kinds={}; A.memories.forEach(m=>kinds[m.kind]=(kinds[m.kind]||0)+1); o+=j(kinds)+'\n'; const cv=A.memories.find(m=>m.turns); o+='CONV '+j(cv,900)+'\n\n'; const ag=A.agent('claude'); … [+324 chars]` ⚠ ERROR
  ```
  Exit code 1
  <anonymous_script>:1
  (()=>{const j=(x,n)=>JSON.stringify(x).slice(0,n||900); let o=''; o+='D01 '+j(A.get('d-01'),3500)+'\n\n'; const m=A.get('h-2019-03-17'); o+='MEM '+j(m,1500)+'\n\n'; const kinds={}; A.memories.forEach(m=>kinds[m.kind]=(kinds[m.kind]||0)+1); o+=j(kinds)+'\n'; const cv=A.memories.find(m=>m.turns); o+='CONV '+j(cv,900)+'\n\n'; const ag=A.agent('claude'); o+='AGENT keys '+Object.keys(ag)+' mem '+Object.keys(ag.memory).map(k=>k+':'+ag.memory[k].length)+'\n'; for(const k in ag.memory) o+=k+' '+j(ag.memory[k][0],900)+'\n'; o+='\nHYP '+j(A.get('cx-h-02'),1600)+'\n'; o+=j(Object.assign({},ag,{memory:0}),900)+'\n'; o+='people '+j(A.people&&A.people.slice(0,2),500); return o})()
                                        ^
  
  TypeError: Cannot read properties of undefined (reading 'slice')
      at j (eval at <anonymous> (file:///C:/Users/abhin/AppData/Local/Temp/peek.mj … [+575 chars]
  ```
- [05:54:42] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{const j=(x,n)=>(JSON.stringify(x)||'undef').slice(0,n||900); let o=''; o+='D01 '+j(A.get('d-01'),3500)+'\n\n'; const m=A.get('h-2019-03-17'); o+='MEM '+j(m,1500)+'\n\n'; const kinds={}; A.memories.forEach(m=>kinds[m.kind]=(kinds[m.kind]||0)+1); o+=j(kinds)+'\n'; const cv=A.memories.find(m=>m.turns); o+='CONV '+j(cv,900)+'\n\n'; const ag=A.agent … [+321 chars]`
  ```
  D01 {"id":"d-01","title":"The white on the sheet","kind":"symbolic","agent":"claude","date":"2025-04-20","strength":0.94,"status":"kept","thesis":"Garrow’s unmarked chart, Melville’s “dumb blankness” and the snow-blind entry of 2019 are one thought: a blank is not experienced as empty, and will not be read as empty.","explanation":"In chapter 7 Garrow understands that the white west of the ridge “would be read”, as deep water or as nothing to fear, whatever he means by it. Melville’s Ishmael finds in a snowfield “a dumb blankness, full of meaning”. Two years before she drafted the chapter, dictating with her eyes bandaged, she said of the Cairngorm plateau that it “did not feel empty … It felt like too much.” The three passages disagree about almost everything else (one is afraid of being believed, one of the universe, one of a hillside) but they agree that whiteness is a surplus. Thorea … [+9152 chars]
  ```
- [05:57:04] RUN `cd /c/Users/abhin/.t3/projects/alexandria && grep -n -i -B2 -A28 "makeGraph" design/shared/CORPUS.md | head -120; node "$TEMP/peek.mjs" "(()=>{const g=A.makeGraph({nodes:3200}); const j=x=>JSON.stringify(x).slice(0,400); const ty={},cl={},ek={},pv={}; g.nodes.forEach(n=>{ty[n.type]=(ty[n.type]||0)+1; cl[n.cluster]=(cl[n.cluster]||0)+1; }); g.edges.forEach(e=>{const k=e.kind+'/'+e.provenance+'/'+(e.inferred?'inf':'ass … [+315 chars]`
  ```
  20-| --- | --- | --- |
  21-| `corpus.js` | ~605 KB | All content and the lookup helpers. Complete on its own. |
  22:| `graph.js` | ~65 KB | `ALEXANDRIA.makeGraph()` and `ALEXANDRIA.graphToTyped()`. |
  23-| `corpus.all.js` | ~670 KB | The two above, concatenated. |
  24-| `corpus-check.mjs` | | `node design/shared/corpus-check.mjs` validates everything below and prints counts and graph timings. |
  25-| `_build/` | | Sources. `node design/shared/_build/build.mjs` regenerates `corpus.js` and `corpus.all.js`. Not needed at runtime. |
  26-
  27-The bundle is larger than first planned (about 600 KB against a 250–450 KB target) because the six
  28-anchor texts are complete and nothing was cut to fit. It parses in a few milliseconds.
  29-
  30----
  31-
  32-## 1. Quick tour, for a designer in a hurry
  33-
  34-`const A = window.ALEXANDRIA;` and then:
  35-
  36-| You are building | Start with | Why |
  37-| --- | --- |  … [+8807 chars]
  ```
- [05:57:54] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{const j=(x,n)=>(JSON.stringify(x)||'undef').slice(0,n||600); let o=''; A.manuscripts.forEach(m=>{o+=j(Object.assign({},m,{chapters:m.chapters.length,repo:Object.keys(m.repo)}),700)+'\n'}); o+=j(A.manuscripts[0].chapters[6],300)+'\n'; o+=j(A.manuscripts[0].repo,500)+'\n'; o+=Object.keys(A.meta)+'\n'+j(A.meta.owner,400)+'\n'+j(A.meta.corresponden … [+355 chars]`
  ```
  {"id":"ms-unlit","title":"The Unlit Coast","kind":"novel","status":"in progress — Part Three stalled","started":"2019-10-21","words":79830,"targetWords":105000,"epigraph":{"text":"It is not down in any map; true places never are.","source":"Herman Melville, Moby-Dick, ch. 12","workId":"w-moby-dick"},"premise":"In 1857 an Admiralty surveyor is sent to fix the position of an island the chart marks “position doubtful”, and finds that the more exactly he measures it the less he is willing to draw.","synopsis":["Summer 1857. Aeneas Garrow, second master and assistant surveyor aboard the hired cutter Kittiwake, is sent to Trosay, an island nine leagues west of Lewis that the only existing chart sh
  {"id":"ms-datum","title":"Datum","kind":"novel","status":"resumed 2025 after seven years — Part Three stalled","started":"2015-02-08","words":48874,"targetWords":80000,"epigraph":{"text":"Who hath la … [+4566 chars]
  ```
- [05:58:57] WRITE `design/directions/07-gloss/js/library.js` (15661 chars)
- [05:59:31] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat >> style.css <<'EOF' /* ── ring IV: the catalogue and the title page ── */ .cat .ln { color: var(--ink2); cursor: pointer; transition: color .12s; } .cat .ln.cur, .cat .ln:hover { color: var(--ink); } .cat .ln.cur.ln-first::before { content: '☞'; font-family: var(--sym); font-style: normal; position: absolute; right: 100%; padding-right: .3em … [+4461 chars]`
  ```
  [pageerror] ref.startsWith is not a function
  [shot] design/directions/07-gloss/shots/_w/l1.png
  ```
- [05:59:38] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e9.mjs" <<'EOF' import fs from 'fs'; let p='js/library.js', s=fs.readFileSync(p,'utf8'); s=s.replace("if (!ref) return null;","if (!ref || typeof ref !== 'string') return null;"); fs.writeFileSync(p,s); EOF node "$TEMP/e9.mjs" && cd ../../.. && D=design/directions/07-gloss && node design/tools/shot.mjs "$D/index.html#library" $D/shot … [+26 chars]`
  ```
  [shot] design/directions/07-gloss/shots/_w/l1.png
  ```
- [05:59:42] LOOKED AT `design/directions/07-gloss/shots/_w/l1.png`
- [05:59:51] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat js/discovery.js && cat > "$TEMP/e10.mjs" <<'EOF' import fs from 'fs'; let p='js/library.js', s=fs.readFileSync(p,'utf8'); s=s.replace("{ t: (given ? ', ' + given : '') + '. ', c: q || undefined }","{ t: (given ? ', ' + given.replace(/\\.$/, '') : '') + '. ', c: q || undefined }"); fs.writeFileSync(p,s); EOF node "$TEMP/e10.mjs"; grep -n "Disc … [+109 chars]`
  ```
  // discovery.js — parallels (stub; the synopsis comes below)
  (function () {
    'use strict';
    const { A } = App;
    const D = window.Discovery = { state: {} };
    D.statusOf = (d) => D.state[d.id] || d.status;
    D.sign = (d) => { const s = D.statusOf(d); return s === 'new' ? '<span class="sym">☞</span> ' : s === 'contested' ? '<span class="c-h">†</span> ' : s === 'kept' ? '<span class="q-h cs">I.V.</span> ' : ''; };
    D.lineHTML = (d, here) => {
      const others = d.nodes.filter(nd => !here.includes(nd.ref)).map(nd => App.esc(App.cite(nd.ref)));
      return D.sign(d) + '<span class="sig">‖ ' + App.esc(d.title) + '</span> <span class="meta">= ' + others.slice(0, 3).join(' = ') + '</span>';
    };
  })();
  js/library.js:49:    P('canons', [{ t: 'Parallels', c: 'b' }, { t: '. ' + A.discoveries.length + ' canons proposed by the glossators: ' }, { t: A.discoveries.filter(d => Discovery.statusOf(d) == … [+1206 chars]
  ```
- [06:00:36] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{const c={}; let o=''; A.discoveries.forEach(d=>{d.nodes.forEach(n=>{const t=A.typeOf(n.ref)+'/'+A.provenanceOf(n.ref); c[t]=(c[t]||0)+1;}); }); o+=JSON.stringify(c)+'\n'+A.discoveries.map(d=>d.nodes.length).join(',')+'\n'; o+=A.discoveries.map(d=>d.thesis.length+'/'+d.explanation.length).join(' ')+'\n'; o+=JSON.stringify(A.get('d-17').response) … [+336 chars]`
  ```
  {"chapter/human":48,"block/book":16,"memory/human":29,"passage/book":28,"memory/correspondent":8,"footnote/book":1,"work/book":2}
  5,5,5,6,3,5,5,5,4,5,4,4,5,5,4,4,3,3,3,5,5,4,5,4,5,3,5,5,3,5
  170/713 170/615 103/581 125/644 133/518 127/626 116/653 127/654 140/618 90/577 162/618 137/587 127/567 125/629 97/478 140/624 74/489 90/647 80/385 117/613 164/613 129/628 99/579 110/437 108/606 135/382 106/640 194/569 104/345 194/624
  {"date":"2025-05-29","stance":"dismissed","text":"No. Trosay is a made-up rock off Lewis. Pytheas can stay out of it.","reason":"Matched on generic features; no support anywhere in the archive."}{"date":"2025-10-14","stance":"contested","text":"I did not do this on purpose and now I can’t stop seeing it."}undefined
  [{"ref":"ms-unlit/01","quote":"his position is from a single bearing and cannot be depended on","role":"an island known by one report"},{"ref":"p-frankenstein- … [+570 chars]
  ```
- [06:02:03] WRITE `design/directions/07-gloss/js/discovery.js` (14315 chars)
- [06:02:18] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat >> style.css <<'EOF' /* ── the synopsis ── */ .f-syn { font: 400 .9375rem/1.375rem var(--serif); font-variant-numeric: oldstyle-nums; color: var(--ink); } .f-synh { font: 400 1rem/1.375rem var(--hand); font-variant-numeric: oldstyle-nums; color: var(--h-deep); } .f-synco { font: italic 400 .90625rem/1.375rem var(--f-co); color: var(--ink); }  … [+2843 chars]`
  ```
  [pageerror] Cannot read properties of null (reading 'short')
  [pageerror] Cannot read properties of null (reading 'short')
  [shot] design/directions/07-gloss/shots/_w/d1.png
  [eval] "#discovery/d-17"
  [shot] design/directions/07-gloss/shots/_w/d2.png
  [eval] "#discovery/d-05"
  [shot] design/directions/07-gloss/shots/_w/d3.png
  ```
- [06:02:32] RUN `cd /c/Users/abhin/.t3/projects/alexandria && D=design/directions/07-gloss && node design/tools/shot.mjs "$D/index.html#reader" - --steps '[{"eval":"(()=>{const A=ALEXANDRIA;const bad=[];A.discoveries.forEach(d=>d.nodes.forEach(n=>{try{App.cite(n.ref)}catch(e){bad.push(n.ref+\" \"+A.typeOf(n.ref)+\" \"+e.message)}}));return bad.join(\" | \")})()"}]' 2>&1 | tail -3`
  ```
  [eval] "t-moby-dick-42:26 block Cannot read properties of null (reading 'short') | t-phaedrus-274:9 block Cannot read properties of null (reading 'short') | t-urn-burial-5:6 block Cannot read properties of null (reading 'short') | t-moby-dick-42:fn1 footnote Cannot read properties of null (reading 'short') | t-urn-burial-5:12 block Cannot read properties of null (reading 'short') | t-moby-dick-42:19 block Cannot read properties of null (reading 'short') | t-moby-dick-42:10 block Cannot read properties of null (reading 'short') | t-confessions-10:10 block Cannot read properties of null (reading 'short') | t-urn-burial-5:1 block Cannot read properties of null (reading 'short') | t-circles:7 block Cannot read properties of null (reading 'short') | t-urn-burial-5:8 block Cannot read properties of null (reading 'short') | t-inferno-1:1 block Cannot read properties of null (reading 'short') |  … [+371 chars]
  ```
- [06:02:41] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e11.mjs" <<'EOF' import fs from 'fs'; let p='js/app.js', s=fs.readFileSync(p,'utf8'); s=s.replace("const tx = A.entry(id).parent; const w = A.get(tx.workId);","const tx = A.get(id.split(':')[0]); const w = A.get(tx.workId);"); s=s.replace("return w.short + ' ' + tx.short.replace('ch. ', '') + (n.startsWith('fn') ? ', note' : ' ¶' + n … [+378 chars]`
  ```
  ch. 42|Chapter 42 ; 274b–277a|274b–277a ; bk. X|Book X, viii–xvii ; ch. V|Chapter V ; Inferno I|Canto I ; Circles|Essay X
  [shot] design/directions/07-gloss/shots/_w/d1.png
  [eval] "#discovery/d-17"
  [shot] design/directions/07-gloss/shots/_w/d2.png
  [eval] "#discovery/d-05"
  [shot] design/directions/07-gloss/shots/_w/d3.png
  ```
- [06:02:55] LOOKED AT `design/directions/07-gloss/shots/_w/d1.png`
- [06:03:03] LOOKED AT `design/directions/07-gloss/shots/_w/d2.png`
- [06:03:03] LOOKED AT `design/directions/07-gloss/shots/_w/d3.png`
- [06:03:16] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat > "$TEMP/e12.mjs" <<'EOF' import fs from 'fs'; let p='js/discovery.js', s=fs.readFileSync(p,'utf8'); s=s.replace("Object.assign(col.style, { left: x + 'px', top: (bodyY - headY) + 'px', width: cw + 'px', height: bodyH + 'px' });","Object.assign(col.style, { left: (x - U(10)) + 'px', top: (bodyY - headY) + 'px', width: (cw + U(20)) + 'px', hei … [+896 chars]`
  ```
  142:      const inner = el('div', 'arc-in');
  ```
- [06:03:44] RUN `cd /c/Users/abhin/.t3/projects/alexandria && node "$TEMP/peek.mjs" "(()=>{let o=''; const r=A.get('cl-r-01'); o+=Object.keys(r)+' '+JSON.stringify(r.sources||r.refs||'').slice(0,300)+'\n'; const st={}; const keys={}; A.agents.forEach(ag=>{for(const k in ag.memory) ag.memory[k].forEach(it=>{Object.keys(it).forEach(q=>{keys[k+'.'+q]=(keys[k+'.'+q]||0)+1}); if(it.status) st[it.status]=(st[it.status]||0)+1;})}); o+=JSON. … [+276 chars]`
  ```
  id,question,date,summary,findings,sources,agent,kind [{"title":"The Rime of the Ancient Mariner (1834 text with the gloss of 1817)","author":"S. T. Coleridge","year":1817,"ref":"w-ancient-mariner"},{"title":"Marginalia: Readers Writing in Books","author":"H. J. Jackson","year":2001,"ref":"w-marginalia"},{"title":"The Footnote: A Curious History","auth
  {"understanding.id":29,"understanding.title":29,"understanding.text":29,"understanding.updated":29,"understanding.revisions":29,"understanding.agent":29,"understanding.kind":29,"interpretations.id":34,"interpretations.target":34,"interpretations.title":34,"interpretations.text":34,"interpretations.date":34,"interpretations.confidence":34,"interpretations.agent":34,"interpretations.kind":34,"hypotheses.id":27,"hypotheses.claim":27,"hypotheses.confidence":27,"hypotheses.status":27,"hypotheses.created":27,"hypotheses.evidence":27,"hypotheses.h … [+2242 chars]
  ```
- [06:05:24] WRITE `design/directions/07-gloss/js/agents.js` (18037 chars)
- [06:05:54] RUN `cd /c/Users/abhin/.t3/projects/alexandria/design/directions/07-gloss && cat >> style.css <<'EOF' /* ── a glossator's memory ── */ .wt1 { font-weight: 250; } .wt2 { font-weight: 330; } .wt3 { font-weight: 400; } .wt4 { font-weight: 480; } .wt5 { font-weight: 570; } .wt6 { font-weight: 670; } .f-cx .wt1, .f-cx .wt2, .f-cxtx .wt1, .f-cxtx .wt2 { font-weight: 300; } .f-cx .wt3, .f-cx .wt4, .f-cxtx .wt3, .f-cxtx .wt4 { fo … [+3367 chars]`
  ```
  [shot] design/directions/07-gloss/shots/_w/a1.png
  [eval] "#agent-memory/codex/cx-h-02"
  [shot] design/directions/07-gloss/shots/_w/a2.png
  [eval] "#agent-memory/claude/cl-h-03"
  [shot] design/directions/07-gloss/shots/_w/a3.png
  [eval] "#agent-memory/antigravity"
  [shot] design/directions/07-gloss/shots/_w/a4.png
  [eval] "#agent-memory/claude/cl-i-02"
  [shot] design/directions/07-gloss/shots/_w/a5.png
  ```
- [06:06:06] LOOKED AT `design/directions/07-gloss/shots/_w/a1.png`
- [06:06:07] LOOKED AT `design/directions/07-gloss/shots/_w/a2.png`