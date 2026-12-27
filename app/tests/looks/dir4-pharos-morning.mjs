// Direction 4 (The Pharos): Morning & One Setup Page stills at 1920x1080.
// From app/: node scripts/look-on-github.mjs library mordant day 1920x1080 empty do=tests/looks/dir4-pharos-morning.mjs
import { captureMorningStills } from './onboarding/pharos-morning.js';

export default async (ctx) => captureMorningStills(ctx);
