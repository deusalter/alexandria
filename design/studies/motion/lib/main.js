import { STUDIES } from '../studies/index.js';
import { params, solo, studyView } from './engine.js';
import { gallery } from './gallery.js';

const P = params();
const id = P.solo || P.study;
if (id) {
  const s = STUDIES.find((x) => x.id === id);
  if (!s) { document.body.textContent = `No study “${id}”.`; }
  else if (P.solo) solo(s, P);
  else studyView(s, P, STUDIES);
} else {
  gallery(STUDIES, P);
}
