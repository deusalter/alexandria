// The ordinary answer before asking for a wider reading. Never launch an agent.
export function answerOnce(page, text = 'The keeper was alone that night.') {
  return page.route('**/api/summon', r => {
    const { agent, prompt, anchor } = r.request().postDataJSON();
    const turns = [
      { id: 'turn-1', by: 'you', text: prompt, status: 'done' },
      { id: 'turn-2', by: agent, text, status: 'done' },
    ];
    const thread = { id: 's-777', agent, anchor, turns };
    return r.fulfill({ contentType: 'text/event-stream', body: 'event: done\ndata: ' + JSON.stringify({ thread, turn: turns[1] }) + '\n\n' });
  }, { times: 1 });
}
