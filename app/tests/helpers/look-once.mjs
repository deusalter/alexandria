// For tests/look.mjs: a script for look.mjs whose first picture cannot be prepared, and whose others are taken in two states.
let n = 0;
export async function prepare() { if (!n++) throw new Error('nothing was prepared'); }
export default async ({ shot }) => { await shot('a b'); await shot('a-b'); };
