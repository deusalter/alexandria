/* What a graph writes beside a thing. */

/** The name of a chapter without its book's, for where it stands in the shape of that book: the shape has that name already. */
export const ownName = (label, shape) => (shape && label.startsWith(`${shape} · `) && label.slice(shape.length + 3).trim()) || label;

/** A name in the room for `most` letters. One that is longer ends where it can be said to end, else after a word, with "…".
    A place in a text (¶ 12, note 3) stays, as it is all that tells two of them apart. */
export function fitName(name, most) {
  if (name.length <= most) return name;
  const at = name.lastIndexOf(' · '),
    place = at > 0 && name.length - at <= 14 ? name.slice(at) : '';
  if (place) return fitName(name.slice(0, at), most - place.length) + place;
  const room = name.slice(0, most),
    end = /^.*[^\s.:;,—–](?=[.:;,]?\s*(?:[:;,—–]|\.\s))/s.exec(room)?.[0] || '';
  if (end.length >= most / 3) return end;
  return room.slice(0, most - 1).replace(/[\s,;:·.—–-]+\S*$/, '') + '…';
}
