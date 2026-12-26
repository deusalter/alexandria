const NAMED = /\b(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
/** Why there was no answer, as it is true now: "It is back at 8pm." was said of the day it stopped, at. */
export const whyNow = (error, at) => {
  const then = new Date(at || Date.now()), today = then.toDateString() === new Date().toDateString();
  return today ? error : error.replace(/ It is back ([^.]*)\./, (all, when) => (NAMED.test(when) && Date.now() - then < 6 * 864e5 ? all : '')).replace(/^((?:(?!It is back).)*) Try again then\b/, '$1 Try again').replace(/ has reached /, ' had reached ');
};
