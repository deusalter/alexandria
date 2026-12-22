/* What is on screen now.
     theme, light   ids of the theme and its light
     route          the address in parts (router.js, parse)
     place          what the open place's mount() returned: { destroy(), focus(), page? }
     about          what is chosen in a place that has no page: { ref } or { refs }, and its title. A question is about it
     page           the open reading page, when there is one: { page, body, col, left, right, items, … } */
export const state = {
  theme: 'mordant',
  light: 'day',
  route: null,
  place: null,
  about: null,
  get page() { return (this.place && this.place.page) || null; },
};
