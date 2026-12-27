// Direction 1 (The Camera Obscura): 9 moments at 1920x1080.
// From app/: node scripts/look-on-github.mjs library mordant day 1920x1080 empty do=tests/looks/dir1-obscura.mjs
import { captureDirection, direction1 } from './onboarding/directions.js';

export default async (ctx) => captureDirection(ctx, direction1);
