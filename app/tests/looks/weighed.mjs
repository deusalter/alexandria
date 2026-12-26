// A claim with as many passages for it and against it as ALEX_LOOK_WEIGHTS says, "3 1".
export default async ({ page, base, headers }) => {
  const [a, b] = (process.env.ALEX_LOOK_WEIGHTS || '3 1').split(' ').map(Number), SAY = ['The nails are counted, and the lime, but not the summer.', 'He says himself that he was rich in sunny hours.', 'A thing costs the life that is given for it.', 'Nobody enters what he does not miss.', 'The ledger ends with the beans.', 'Time is but the stream he goes fishing in.'];
  await page.evaluate(async ([a, b, base, headers, SAY]) => {
    const send = async (to, body, method = 'POST') => { const r = await fetch(base + to, { method, headers: { ...headers, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(to + ' ' + await r.text()); return r.json(); }, get = (to) => fetch(base + to, { headers }).then((r) => r.json());
    const { projects } = await get('/api/scholar/projects'), id = projects[0].id, { notes } = await get(`/api/scholar/projects/${id}/notes`), claim = notes.find((n) => n.kind === 'claim'), old = notes.find((n) => n.kind === 'evidence').links[0], more = async (relation, n) => { for (let i = 1; i < n; i++) await send(`/api/scholar/projects/${id}/notes`, { kind: 'evidence', title: SAY[(i + (relation === 'supports' ? 0 : 3)) % SAY.length], body: SAY[(i + (relation === 'supports' ? 0 : 3)) % SAY.length], parentId: claim.id, links: [{ ...old, relation }] }); };
    await more('supports', a); await more('contradicts', b);
  }, [a, b, base, headers, SAY]);
  await page.reload(); await page.waitForSelector('.ask-both .ask-one'); await page.waitForTimeout(500);
};
