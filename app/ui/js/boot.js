/* Inserts the worn theme's and opening place's stylesheets during HTML parsing,
   so they block first paint in the exact cascade order without loading unused themes or places. */
(() => {
  const b = window.__AX_BOOT;
  if (!b) return;
  const hrefs = [b.themeCss, ...(b.placeCss || [])];
  if (document.readyState === 'loading') {
    let html = '<link rel="stylesheet" href="' + b.themeCss + '"><meta name="ax-themes"><link rel="stylesheet" href="css/places.css">';
    for (const href of b.placeCss || []) html += '<link rel="stylesheet" href="' + href + '">';
    html += '<meta name="ax-places">';
    document.write(html);
    return;
  }
  const head = document.head;
  if (!head) return;
  const add = (tag, attrs) => {
    const el = document.createElement(tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    head.appendChild(el);
  };
  add('link', { rel: 'stylesheet', href: b.themeCss });
  add('meta', { name: 'ax-themes' });
  add('link', { rel: 'stylesheet', href: 'css/places.css' });
  for (const href of hrefs.slice(1)) add('link', { rel: 'stylesheet', href });
  add('meta', { name: 'ax-places' });
})();
