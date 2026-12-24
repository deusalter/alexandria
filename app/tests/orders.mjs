// What you say to an agent: answered in words, unless it is an order to show things otherwise. In doubt it is answered.
import { isOrder } from '../ui/js/orders.js';

const NAMES = ['mordant', 'legenda', 'glossa', 'tacet'];
const ANSWERED = {
  reader: [
    // questions that name a light, an order, a theme
    'How many words a day should I write?', 'Does he return to this theme later?', 'Which reading is right?', 'What day is it in the story?', 'Is the style too heavy', 'What do my notes say of the harbour?', 'Could you tell me what the light stands for?', '¿Qué significa el color?', 'In what order did he write them', 'Can you see why he leaves at night?', 'Why is the type set so small in the first edition?',
    // sentences that ask nothing and order nothing
    'The quiet in this chapter frightens me', 'I do not believe the light is real', 'My notes on the harbour say otherwise', 'He calls the day his enemy', 'Not sure this reading holds', 'He put the lamp out and set the light low', 'She made it darker than it was', 'The light of the day',
    // orders for words
    'Compare the two chapters', 'More about the winter he describes', 'Any thoughts on the order of the chapters', 'Give me his reasons for leaving at night', 'Show me where the lamp goes dark', 'A word on the colour of the sea', 'Find the other place where it is winter', 'Give me the theme of this chapter', 'Show me the colours he uses', 'Give me the page where he dies', 'Take notes on the quiet scenes', 'Use the text to explain the light', 'Keep the tone quiet in your answer', 'I want to understand the light', 'Step back from the text and say what it is about', 'Calm him down',
    'Put this into plain words', 'Make sense of this for me', 'Make a note of this', 'Turn this page into a list', 'More light on this, please', 'Move on to the next idea', 'I would like to know who she is', 'I want more about the wide sea', 'Set the scene for me', 'That night he did not sleep', 'Less is more', 'Hide and seek, what does it mean', 'No light', 'Add this to my notes', 'Leave out the notes in your answer', 'Clear the text of old spellings', 'Change the words to modern English',
  ],
  studio: [
    'In what order should these chapters stand?', 'Should the first chapter be smaller?', 'Rewrite this in a quieter style', 'Suggest a better order for these scenes', 'This scene feels too dark for a second chapter', 'The order of these chapters bothers me', 'I need a warmer ending', 'Help me with the style of this page', 'Give me three titles for the night chapter', 'My column on whales, but shorter', 'Make this scene darker', 'Make this chapter shorter', 'Give the scene a warmer light', 'Expand this', 'Switch to the present tense', 'Open with the night scene', 'He wrote five hundred words a day', 'The goal of these words is quiet', 'Cut this to two hundred words', 'How many words had he written by March?',
    // the text, the lines and a tone are what you write, as long as nothing says otherwise
    'Softer', 'Quieter', 'Make it better', 'Make it shorter', 'Lighten the text', 'Tidy the text', 'Expand the text', 'Rearrange the text', 'Collapse the lines into one', 'Put more light into the text', 'Clear the page of adverbs', 'Move the third scene before the second', 'Drop the last page', 'I wrote 500 words today', 'One of the words I use every day', 'Ten words by the sea',
  ],
  library: ['Which of these did I read last winter?', 'What should I read tonight?', 'Something short for a winter evening', 'I liked the dark one about whales', 'More like the last one, but warmer', 'My notes on whales are thin', 'Show me what I read in winter', 'The oldest book I have', 'Books about winter', 'Lead me to something new'],
  morning: ['What day is it?', 'So what is the theme of this week?', 'I dreamt of the page I read yesterday', 'The day was long', 'Give me another word for slate', 'Tell me how to begin the second chapter', 'What did I leave under the book?', 'Should I move the storm to the second chapter?', 'Put it this way: I was tired', 'I put the book down', 'The first question was better', 'Open the book'],
  memory: ['Why do you believe this?', 'What is contested here?', 'I never said that by the way'],
};
const ORDERS = {
  reader: [
    'Make it darker', 'Could you make the page darker?', 'Please could you make the page darker?', 'Hey, can you make it warmer?', 'Would you put my notes beside the page?', 'Dim the page', 'Move the notes under the text', 'Put my notes beside the page', 'Show my notes beside it', 'Turn the colours down', 'Give me a wider margin', 'Hide everything but the text', 'Set the page for drafting', 'set this page for reading late at night', 'make the text size bigger and edit this paragraph', 'make this look like a winter night', 'make this warmer for night', 'Make room for my notes', 'Increase the line spacing', 'Use a bigger font', 'Switch to night', 'Switch to Glossa', 'Put it in the Legenda theme', 'Keep this view', 'Undo that', 'Step back', 'Show me what matters', 'This is too bright, make it darker',
    'I want larger type', 'I’d like a warmer light', 'Let’s have more contrast', 'Can we have larger type?', 'Larger type', 'A warmer light, please', 'Something easier on my eyes', 'A narrower column', 'Less clutter', 'Dark theme', 'Night, please', 'Darker?', 'Notes beside the text', 'The text is hard to read, make it bigger', 'Take away the navigation', 'Get rid of the clutter', 'Turn it down a bit', 'Go back to Mordant', 'Tone down the colours', 'Only the text', 'No navigation',
  ],
  studio: ['Hide the navigation', 'Can you make this wider?', 'Widen the column', 'Fold the chapters', '500 words a day', 'Write 500 words a day', 'I want ninety thousand words by March', 'set a target of 90,000 words by 1 March', 'Two thousand words a week by the end of June', 'Calmer page', 'Make the type smaller'],
  library: ['Newest first', 'Sort by author', 'By title', 'Group the books by year', 'Order the shelf by year', 'Show only my notes', 'Pull forward what bears on exile', 'What bears on exile?', 'Review order: newest first', 'Could you sort these by title?', 'Make it darker', 'By author, then by year', 'Put the oldest on top', 'Alphabetical'],
  morning: ['Lead with the lake', 'Compose another page', 'Another question', 'Suggest another question', 'Write another question', 'Begin with my draft', 'Please could you put the lake first?', 'Move the book to the bottom', 'Put my note under the book', 'Take the discovery off', 'Without the question', 'Something quieter today', 'The lake first', 'Swap the book and the question', 'Lead with the lake, and leave out the book'],
  memory: ['Only contested', 'Show the dismissed', 'By confidence', 'Strongest first', 'Clear the filter'],
  graph: ['What is strongest here?'],
};
let bad = 0;
// A long text is over in a moment, whatever words it is made of: a pattern that can be read in two ways would never come to an end here.
for (const x of ['light '.repeat(800) + '!x', 'bigger '.repeat(800) + 'x', 'make it ' + 'a bit '.repeat(800) + 'x', 'put my notes '.repeat(800), 'ten words '.repeat(800)]) for (const place of ['studio', 'morning', 'library']) isOrder(x, place, NAMES);
for (const [name, all, want] of [['answered in words, whatever it names', ANSWERED, false], ['an order arranges, however it is said', ORDERS, true]]) {
  const wrong = Object.entries(all).flatMap(([place, l]) => l.filter((x) => isOrder(x, place, NAMES) !== want).map((x) => `${place}: ${x}`)), n = Object.values(all).flat().length;
  console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${name} (${n})${wrong.length ? '\n  ' + wrong.join('\n  ') : ''}`); bad += wrong.length;
}
console.log(`failed: ${bad}`); process.exit(bad ? 1 : 0);
