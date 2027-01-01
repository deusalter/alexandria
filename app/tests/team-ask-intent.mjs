import assert from 'node:assert/strict';
import { asksForWork } from '../ui/team/intent.js';

const questions = [
  '',
  '   ',
  'What is Bram hiding?',
  'Why does the tally matter?',
  'Who saw him leave?',
  'Where did Ines go in chapter 1?',
  'When does the storm arrive?',
  'How late is it?',
  'How can I make this sharper?',
  'What should I change here?',
  'Why did he change his mind?',
  'Does it hold?',
  'Does this follow?',
  'Does Bram know about the ledger?',
  'Is this consistent with chapter 1?',
  'Should I cut the second paragraph?',
  'Would it be better to rewrite this?',
  'What if she lied about the key?',
  'Can you tell me what Bram is hiding?',
  'Could you explain why she left?',
  'Could you check whether the dates match?',
  'Can you summarize this chapter?',
  'Summarize this chapter.',
  'Count all the carts.',
  'Give me feedback on the dialogue.',
  'Give me a hint about chapter 3.',
  'I changed the harbour to a cove in chapter 1. Does chapter 2 still fit?',
  'Will Bram find the letter?',
  'Can Bram reach the harbour before dusk?',
  'I want to know what Bram is hiding.',
  '@claude What is Bram hiding?',
  '/voice Does she sound like herself?',
];

const workRequests = [
  'Tighten the winter tide rhythm.',
  'Make her reasons for leaving hold up.',
  '@co Make her reasons hold up.',
  'Change it.',
  'Replace this.',
  'Rewrite the second paragraph in past tense.',
  'Can you tighten this scene?',
  'Could you add a line about the lantern?',
  'Would you cut the repetition here?',
  'Will you fix the spelling in this paragraph?',
  'Please cut the repetition here.',
  'Write how it begins.',
  'Plan the next chapter from the notes. Save the plan as a note in Plot.',
  'Update Bram’s note with what he knows.',
  'Fix the contradiction with chapter 1.',
  'Remove the reference to the horse.',
  'This scene drags. Shorten the dialogue.',
  'Why does this drag? Cut the second sentence.',
  'Make her reasons hold up, and cut what drags.',
  'Deepen Bram’s motivation here.',
  'Turn this summary into a scene.',
  'Create a note for the ferryman.',
  'Give Bram a sharper reply.',
  'Put this in past tense.',
  'Say it better.',
  'I want you to tighten this dialogue.',
  '/copyedit Fix the punctuation in this paragraph.',
];

for (const q of questions) {
  assert.equal(asksForWork(q), false, `expected Answer (false) for: ${JSON.stringify(q)}`);
}
for (const w of workRequests) {
  assert.equal(asksForWork(w), true, `expected Work (true) for: ${JSON.stringify(w)}`);
}

console.log(`checked ${questions.length + workRequests.length} prompts, failed: 0`);
