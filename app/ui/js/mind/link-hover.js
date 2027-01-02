/* Quiet hover & keyboard-focus preview for resolved [[wikilinks]] in Notes.
   Shows the target note's title, folder, and opening lines (or the targeted #Heading / #^block)
   after a short deliberate rest on hover or keyboard focus, without blocking clicks or firing while editing. */
import { on } from '../bus.js';
import { h } from '../dom.js';
import { menuOpen } from '../menu.js';
import { calm } from '../overlay.js';
import { extractBlockSlice, extractHeadingSlice } from './embed.js';
import { ask, asRead, isNote, parent, stem } from './folders.js';
import { blocksOf, headOf } from './markdown.js';

const SHOW_DELAY_MS = 320;
const HIDE_GRACE_MS = 180;
const CACHE_LIMIT = 40;
const cache = new Map(); // path -> { title, folder, content }

on('notes:changed', () => cache.clear());
on('archive:changed', () => cache.clear());

function parseLinkHref(href) {
  const raw = String(href || '');
  if (!raw.startsWith('#human-memory/n/')) return null;
  const rest = raw.slice('#human-memory/n/'.length);
  const q = rest.indexOf('?');
  const pathPart = q >= 0 ? rest.slice(0, q) : rest;
  const query = q >= 0 ? new URLSearchParams(rest.slice(q + 1)) : null;
  let path;
  try { path = decodeURIComponent(pathPart); } catch { path = pathPart; }
  if (!path || !isNote(path)) return null;
  return { path, at: query?.get('at') || '' };
}

async function loadNote(path) {
  if (cache.has(path)) {
    const hit = cache.get(path);
    cache.delete(path);
    cache.set(path, hit);
    return hit;
  }
  const res = await ask('/api/notes/file', { path }).catch(() => null);
  const note = res?.note;
  if (!note || typeof note.content !== 'string') return null;
  const rec = { title: note.title || stem(path), folder: note.folder ?? parent(path), content: note.content };
  cache.set(path, rec);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return rec;
}

function excerptOf(rec, at) {
  const src = String(rec.content || '').replace(/\r\n/g, '\n');
  let slice = src;
  let sub = '';
  if (at) {
    if (at.startsWith('^')) {
      const b = extractBlockSlice(src, at);
      if (b) { slice = b; sub = at.slice(1); }
    } else {
      const s = extractHeadingSlice(src, at);
      if (s) { slice = s; sub = at; }
    }
  }
  const blocks = blocksOf(slice).filter(b => !['front', 'comment', 'rule'].includes(b.kind));
  const out = [];
  for (let i = 0; i < blocks.length && out.length < 4; i++) {
    const b = blocks[i];
    const raw = slice.slice(b.start, b.end).trim();
    if (!raw) continue;
    if (i === 0 && b.kind === 'head' && !at && headOf(b, slice).words.trim() === rec.title.trim()) continue;
    let clean = '';
    if (b.kind === 'list') {
      const items = raw
        .split('\n')
        .map(line =>
          asRead(
            line
              .replace(/(^|\s)\^[\w-]+(?=\s*$)/, '')
              .replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX/-]\][ \t]+)?/, ''),
          ).trim(),
        )
        .filter(Boolean);
      clean = items.join(' · ');
    } else {
      clean = asRead(raw.replace(/(^|\s)\^[\w-]+(?=\s*$)/gm, '')).trim();
    }
    if (clean) out.push({ kind: b.kind === 'head' ? 'h' : 'p', text: clean.length > 260 ? clean.slice(0, 257).trimEnd() + '…' : clean });
  }
  return { sub, lines: out };
}

/** Attaches deliberate hover previews to resolved `a.wl` links inside `container`. Returns a cleanup function. */
export function attachLinkHover(container, scroll) {
  if (!container) return () => {};
  let card = null;
  let activeLink = null;
  let showTimer = 0;
  let hideTimer = 0;
  let seq = 0;

  const clearTimers = () => {
    clearTimeout(showTimer); showTimer = 0;
    clearTimeout(hideTimer); hideTimer = 0;
  };

  const hide = () => {
    clearTimers();
    seq++;
    if (activeLink && card?.id && activeLink.getAttribute('aria-describedby') === card.id) {
      activeLink.removeAttribute('aria-describedby');
    }
    activeLink = null;
    if (card) { card.remove(); card = null; }
  };

  const scheduleHide = () => {
    clearTimeout(showTimer); showTimer = 0;
    if (!card) { activeLink = null; return; }
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, HIDE_GRACE_MS);
  };

  const position = (el, linkRect) => {
    const gap = 8;
    const margin = 10;
    const cr = el.getBoundingClientRect();
    let left = linkRect.left;
    if (left + cr.width > innerWidth - margin) left = innerWidth - margin - cr.width;
    if (left < margin) left = margin;
    let top = linkRect.bottom + gap;
    let from = 'down';
    if (top + cr.height > innerHeight - margin && linkRect.top - gap - cr.height >= margin) {
      top = linkRect.top - gap - cr.height;
      from = 'up';
    }
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(Math.max(margin, top)) + 'px';
    calm(el, { from, pace: 'quick' });
  };

  const showFor = async (linkEl) => {
    if (!linkEl.isConnected || !container.isConnected) return;
    if (container.querySelector('.md-edit') || menuOpen()) return;
    const parsed = parseLinkHref(linkEl.getAttribute('href'));
    if (!parsed) return;
    const mine = ++seq;
    const rec = await loadNote(parsed.path);
    if (mine !== seq || activeLink !== linkEl || !linkEl.isConnected || container.querySelector('.md-edit') || menuOpen()) return;
    if (!rec) return;
    const linkRect = linkEl.getBoundingClientRect();
    if (scroll) {
      const sr = scroll.getBoundingClientRect();
      if (linkRect.bottom <= sr.top || linkRect.top >= sr.bottom) return;
    }
    const { sub, lines } = excerptOf(rec, parsed.at);
    const folderLabel = rec.folder ? rec.folder.split('/').join(' › ') : '';
    const el = h(
      'div',
      { id: `wl-hover-${mine}`, class: 'wl-hover ov', role: 'tooltip', 'data-path': parsed.path },
      h('a', { class: 'wl-hover-title', href: linkEl.getAttribute('href') }, rec.title),
      folderLabel || sub ? h('div', { class: 'wl-hover-meta' }, [folderLabel, sub].filter(Boolean).join(' · ')) : null,
      lines.length
        ? h('div', { class: 'wl-hover-body' }, ...lines.map(l => h(l.kind === 'h' ? 'div' : 'p', { class: l.kind === 'h' ? 'wl-hover-h' : null }, l.text)))
        : h('p', { class: 'wl-hover-empty' }, 'Empty note'),
    );
    el.addEventListener('pointerenter', () => { clearTimeout(hideTimer); hideTimer = 0; });
    el.addEventListener('pointerleave', scheduleHide);
    el.addEventListener('focusout', e => {
      const to = e.relatedTarget;
      if (to && (el.contains(to) || (activeLink && activeLink.contains(to)))) return;
      hide();
    });
    el.addEventListener('click', hide);
    if (card) card.remove();
    card = el;
    linkEl.setAttribute('aria-describedby', el.id);
    document.body.append(el);
    position(el, linkRect);
  };

  const scheduleFor = linkEl => {
    if (!linkEl || !container.contains(linkEl)) return;
    if (container.querySelector('.md-edit') || menuOpen()) return;
    if (activeLink === linkEl) { clearTimeout(hideTimer); hideTimer = 0; return; }
    clearTimers();
    if (card) {
      if (activeLink && card.id && activeLink.getAttribute('aria-describedby') === card.id) {
        activeLink.removeAttribute('aria-describedby');
      }
      card.remove();
      card = null;
    }
    activeLink = linkEl;
    showTimer = setTimeout(() => { showTimer = 0; void showFor(linkEl); }, SHOW_DELAY_MS);
  };

  const onOver = e => {
    if (e.pointerType === 'touch') return;
    const linkEl = e.target?.closest?.('a.wl:not(.new)');
    scheduleFor(linkEl);
  };

  const onOut = e => {
    if (!activeLink) return;
    const to = e.relatedTarget;
    if (to && (activeLink.contains(to) || (card && card.contains(to)))) return;
    if (activeLink.matches(':focus-visible')) return;
    if (e.target?.closest?.('a.wl') === activeLink) scheduleHide();
  };

  const onFocusIn = e => {
    const linkEl = e.target?.closest?.('a.wl:not(.new)');
    if (!linkEl || !linkEl.matches(':focus-visible')) return;
    scheduleFor(linkEl);
  };

  const onFocusOut = e => {
    if (!activeLink) return;
    const to = e.relatedTarget;
    if (to && (activeLink.contains(to) || (card && card.contains(to)))) return;
    if (e.target?.closest?.('a.wl') === activeLink) hide();
  };

  const onKey = e => {
    if (e.key === 'Escape' && card) {
      e.preventDefault();
      e.stopPropagation();
      hide();
    }
  };

  const onScroll = () => {
    if (activeLink && !card && activeLink.matches(':focus-visible')) return;
    hide();
  };

  container.addEventListener('pointerover', onOver);
  container.addEventListener('pointerout', onOut);
  container.addEventListener('focusin', onFocusIn);
  container.addEventListener('focusout', onFocusOut);
  container.addEventListener('pointerdown', hide);
  scroll?.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', onKey, true);

  return () => {
    hide();
    container.removeEventListener('pointerover', onOver);
    container.removeEventListener('pointerout', onOut);
    container.removeEventListener('focusin', onFocusIn);
    container.removeEventListener('focusout', onFocusOut);
    container.removeEventListener('pointerdown', hide);
    scroll?.removeEventListener('scroll', onScroll);
    document.removeEventListener('keydown', onKey, true);
  };
}
