# Compositions

An agent can make the graph beautiful in a way nobody drew beforehand. It does not choose from a list, and it does not hand over a program: it writes a few **formulas** over what is true of the things in your archive, and the app draws them.

A **composition** is a look for one graph: a few colours and a few formulas, with a title, signed by the agent that made it. You leaf through those you have as pictures of your own graph, and wear one.

## A formula

```
mix(ash, ember, (1 - age)^2) * (0.8 + 0.2 * wave(time * 0.1 + one))
```

The newer a thing, the more ember it has, and each breathes slowly in its own time.

- Two kinds of value: **numbers** and **colours**. A colour is written `#rrggbb` or by a name.
- `+ - * / % ^`, `< <= > >= == !=`, `and or not`, and `a ? b : c`. What is not so is 0, what is so is 1.
- Colours are mixed the way the eye sees them (OKLab), so halfway between two colours looks like halfway. `colour * 0.5` is darker, not duller. `colour + colour` adds their light.
- Names are whatever the part of the graph knows: the age of a thing, how many ties it has, where it stands, the time in seconds. A formula that uses a name nobody knows is refused, and told which names there are.

| Written | Gives |
| --- | --- |
| `min max abs floor fract sqrt exp sin cos` | as in arithmetic |
| `clamp(x)`, `clamp(x, low, high)` | x kept between 0 and 1, or between two numbers |
| `wave(x)` | up and down between 0 and 1, once for each 1 of x |
| `step(edge, x)`, `smoothstep(from, to, x)` | 0 to 1 at an edge, at once or softly |
| `hump(x, at, wide)` | 1 at one place, fading on both sides |
| `dist(x, y)`, `angle(x, y)` | how far, and which way round (0 to 1) |
| `line(x, wide)` | thin lines, one at each whole x |
| `noise(x, y, z)`, `clouds(x, y, z)` | soft and uneven, 0 to 1; z may be left out |
| `random(x)` | a number of its own for each x |
| `mix(a, b, t)` | from a to b, numbers or colours |
| `ramp(t, colour, colour, …)` | through several colours as t goes from 0 to 1 |
| `pick(n, colour, colour, …)` | the colour of number n, and round again |
| `lch(lightness, strength, hue)` | a colour from numbers; the hue goes once round from 0 to 1 |
| `light(colour, x)`, `colourful(colour, x)` | the same colour with that lightness, or that much more or less of it |
| `lightness(colour)` | how light it is, 0 to 1 |

## What the app does with it

`app/ui/graphs/formula.js` holds all of it, and needs nothing else.

1. `read` turns the text into a tree. What cannot be read is refused in a sentence that says where, so that an agent can mend it.
2. `check` goes over the tree before anything is drawn. It finds what kind of value comes out, what it costs to draw, and how often in a second it could go up and down.
3. `glsl` writes the shader. Only numbers, names and functions this file knows are ever written: no text of an agent's reaches the graphics card, and nothing it sends is run.
4. `value` works out the same formula as plain arithmetic, so that the app can measure a composition (can this name be read on this ground?) without looking at a picture. `tests/ui-formula.mjs` draws every function on the card and compares.

## What always holds

- **Nothing flashes.** Whatever is drawn may go up and down three times a second at most. This is found from the formula for the worst second there can be, not by watching, so it can refuse a little too much and should never let through what flashes. What goes up or down by less than a tenth, of all the light there is, is no flash. `tests/formula.mjs` counts how often many formulas truly go up and down, many of them made up by chance, and compares.
- **Nothing breaks the drawing.** Dividing by nothing, a root of less than nothing and the like come to a plain number.
- **Names can be read.** The app works the formulas out where names stand, writes the names light or dark after what it finds, and puts a firm halo behind them where the ground alone would leave less than 4.5 to 1.
- **Whose it is stays plain.** What you wrote stands in your hand, and what an agent supposed is dotted. A composition can give them colours. It cannot change their form.
- **A small text stays a small shader.** At most 1,200 characters, 60 levels, 16 colours in a row, and numbers up to a million.

## A composition

```json
{
  "graph": "murmuration",
  "title": "Embers over a cold estuary",
  "colours": { "ash": "#3b3f46", "ember": "#ff7a2f" },
  "names": { "heat": "(1 - read)^2" },
  "bird": { "colour": "mix(ash, ember, heat)", "light": "heat" },
  "reason": "What you read last still glows."
}
```

- `colours` are at most 16, and `names` at most 24: a name is a formula that others may use.
- Each graph has **parts**: the land, the sea, the sky and the ties of the Planet, the panes and the ground of Cloisonné, the birds and the sky of Murmuration, the stars, the sky and the engraved figures of Uranographia, the plate and the marks of Pixelfield. What can be said about a part, and what is true there, is in `PARTS` in `app/ui/graphs/composed.js`. A part that is not named stays as it is.
- Text is never a formula's business. The names of your books keep the graph's own ink and halo.

## How one is made

You open *Pictures* in the Graph (`#graph/pictures`, or `P`), write what you have in mind or nothing, and press an agent's name.

1. The app draws your graph out of sight and takes a picture of it (`window.graph.picture()`, `app/ui/graphs/picture.js`).
2. The agent gets the vocabulary, your groups in numbers with their names, your wish and the picture (`app/ui/graphs/telling.js`). What you marked never to be sent is left out, and then the picture carries no names at all. What was sent is listed in Settings, *Sent*.
3. What comes back is read and checked by the server before anything is drawn. If it is refused, the agent is told why, with what it wrote.
4. The app draws it, takes the picture, and the agent looks at what it made. It mends it or says it is done: twice at most.
5. Only then is it shown sharp, and kept.

To have one **changed**, press *Change* under it. The blank sheet is laid over it like tracing paper, you write what should be different, and the agent gets the composition itself along with the picture. What it makes is kept beside the first, which stays as it was.

After the paintings hang the five drawings as they are. *Wear* gives you one of them, and *Paint* lays the blank sheet over it.

An agent that looks and thinks takes from one minute to several. You can do something else meanwhile, or stop it: then nothing is kept.

## How they are kept

Two files a person can open, in the archive's `compositions/`: `<title>.json`, and `<title>.jpg`, the picture of it on your graph. The endpoints are in `app/CONTRACT.md`.

- *Wear* puts it on your graph, in every theme, until you wear another, take it off or choose a graph by its name.
- *Hand on* gives you the `.json` without what is yours: no groups, no wish, no reason. *From a file* on the blank sheet takes one in and draws it on your own graph.
- *Throw away* moves both files to the archive's trash.
