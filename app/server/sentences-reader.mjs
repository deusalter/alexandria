// The process that reads passages for sentences.mjs: a text comes in, its numbers go out. It sends nothing anywhere else,
// writes nothing, and ends with the app.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { readSentenceModel } from './sentences.mjs';

const [file, sha256] = process.argv.slice(2);
process.on('disconnect', () => process.exit(0));
try {
  const bytes = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Not the file it should be.');
  const model = readSentenceModel(bytes);
  process.on('message', (text) => process.send({ said: model.encode(String(text)) }));
  process.send({ ready: true });
} catch {
  process.exit(1);
}
