// Direction 4 (The Pharos v3): 6 stills at 1920x1080 (first 10 seconds + 3 interactive stations).
// From app/: node scripts/look-on-github.mjs library mordant day 1920x1080 empty do=tests/looks/dir4-pharos-v3.mjs
import { capturePharosV3 } from './onboarding/pharos-v3.js';

export default async (ctx) => capturePharosV3(ctx);
