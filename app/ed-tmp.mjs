import fs from 'node:fs';
const ed=(f,...p)=>{let t=fs.readFileSync(f,'utf8');for(const [a,b] of p){ if(t.split(a).length!==2) throw new Error('not once: '+a); t=t.replace(a,()=>b);}fs.writeFileSync(f,t);};
ed('CONTRACT.md',
["errands/e-<nnn>.json                 an agent sent off with a question:","errands/e-<number>.json              (the moment it was sent and three digits by chance; three digits alone in older ones) an agent sent off with a question:"],
["ends every removal before it. |\n| `GET /api/sync/conflicts` ","ends every removal before it. What an agent made twice is settled without asking: of two errands under one number both stay, one under a number both computers work out alike; one errand that went on in two places stays as the later `at` has it, with what you decided and saw on either; of two looks under one name both stay, each with its picture; of two morning pages for one day the later stays. What gives way goes to `.trash/`. |\n| `GET /api/sync/conflicts` "]);
ed('server/agents/errands.mjs',["two computers that are apart never give the same one","so that two computers that are apart do not give the same one"]);
