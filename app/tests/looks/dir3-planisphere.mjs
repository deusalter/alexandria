// Direction 3 (The Planisphere): 9 moments at 1920x1080.
// From app/: node scripts/look-on-github.mjs library mordant day 1920x1080 empty do=tests/looks/dir3-planisphere.mjs
import { captureDirection, direction3 } from './onboarding/directions.js';

export default async (ctx) => captureDirection(ctx, direction3);
