// Direction 4 (The Pharos): 7 stills at 1920x1080.
// From app/: node scripts/look-on-github.mjs library mordant day 1920x1080 empty do=tests/looks/dir4-pharos.mjs
import { capturePharos } from './onboarding/pharos.js';

export default async (ctx) => capturePharos(ctx);
