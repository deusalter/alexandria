// Direction 2 (The Press Bed): 9 moments at 1920x1080.
// From app/: node scripts/look-on-github.mjs library mordant day 1920x1080 empty do=tests/looks/dir2-press.mjs
import { captureDirection, direction2 } from './onboarding/directions.js';

export default async (ctx) => captureDirection(ctx, direction2);
