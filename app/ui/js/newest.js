/* A page that is asked for again whenever something changes may get two answers in the wrong order. The older one is
   never shown over the newer: each call gives what was asked for last among all that has come. */
import { api } from './archive.js';

export function newest(field) {
  let asked = 0,
    shown = 0,
    have = null;
  return (method, url, body) => {
    const n = ++asked;
    return api(method, url, body).then(r => {
      if (n > shown) {
        shown = n;
        have = r[field];
      }
      return have;
    });
  };
}
