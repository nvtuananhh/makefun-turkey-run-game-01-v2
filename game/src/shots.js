// The screenshot scenes behind ?shot=title|play|kitchen|barn|escaped|caught. Each
// one plays the real rules forward from a fresh world for a fixed number of steps,
// steered by a simple autopilot (run right, jump when a hazard is close, chase the
// lowest corn), so the frame is what a short game really looks like and the same
// seed always gives the same frame. The cover scene runs in the kitchen, where the
// oven, a falling knife and the farmer share the frame with the HUD; the barn
// scene catches the turkey hidden in the haystack while the farmer searches.
// Scenes that jump the run forward set the score to what those metres would have
// earned, so the HUD never shows a score below the distance.

import { STEP, TURKEY, FIELD, FARMER, HAZARD, HAYSTACK, KNIFE } from './config.js';
import { EVENT_CAUGHT, EVENT_ESCAPED } from './world.js';
import { SCREEN_CAUGHT, SCREEN_ESCAPED, SCREEN_PLAY, SCREEN_TITLE } from './render.js';

const TITLE_SECONDS = 4;
const PLAY_SECONDS = 9;
const KITCHEN_SECONDS = 5;
const BARN_SECONDS = 6;
const END_LIMIT_SECONDS = 600;
const SAMPLE = 1 / 30;

/** Seconds the autopilot looks ahead when it decides whether to jump. */
const HORIZON_PLAY = 0.5;
const HORIZON_CAUGHT = 0.12;

/** True when a hazard is close enough ahead that the turkey must jump now. Each
 * kind has its own trigger: the wide oven is jumped late, the rolling pin
 * earlier because it rolls towards the turkey. The horizon scales the triggers,
 * so the hurried pilot of the caught scene jumps far too late. */
function hazardAhead(world, horizon) {
  const turkey = world.turkey;
  if (!turkey.onGround) return false;
  const scale = horizon / HORIZON_PLAY;
  for (const hazard of world.hazards) {
    const base = hazard.kind === 'oven' ? 130 : hazard.kind === 'pin' ? 180 : 200;
    const gap = hazard.x - turkey.x;
    if (gap > 0 && gap < base * scale) return true;
  }
  return false;
}

function autopilot(world, farmer, horizon, allowSprint) {
  // Always run forward: chasing corn leftwards lets the farmer close in, so
  // the pilot only ever moves right — except to sidestep a falling knife,
  // which it dodges by stepping away from the knife's line.
  const turkey = world.turkey;
  let move = 1;
  for (const knife of world.knives) {
    if (knife.y > 0 && knife.y < 520
      && Math.abs(knife.x + knife.width / 2 - (turkey.x + TURKEY.width / 2)) < 70) {
      move = knife.x + knife.width / 2 > turkey.x + TURKEY.width / 2 ? -1 : 1;
      break;
    }
  }
  const jump = hazardAhead(world, horizon);
  const sprint = allowSprint !== false && farmer.gapTo(world.turkey.x) < 220;
  return { move, jump, hide: false, sprint };
}

function runForward(world, farmer, seconds, horizon, allowSprint) {
  for (let index = 0; index < seconds / STEP; index += 1) {
    const pilot = autopilot(world, farmer, horizon, allowSprint);
    const events = world.step(STEP, pilot.move, pilot.jump, pilot.hide, pilot.sprint, farmer);
    farmer.update(STEP, world.turkey, world.stageIndex, world.turkey.hidden, world.scrollRate);
    if (events & EVENT_CAUGHT || events & EVENT_ESCAPED) break;
  }
}

/** A score a real run would have at this point: the distance plus the bonuses
 * earned so far — corn, near misses, and one stage bonus per stage reached.
 * The staged scenes jump the run forward, so the score is set to what those
 * metres would have earned instead of starting from zero. */
function plausibleScore(world) {
  return Math.floor(world.distance)
    + world.cornCollected * 10
    + world.nearMisses * 5
    + world.stageIndex * 150;
}

/** Jump the run to a later stage and play it forward for a few real seconds,
 * so the frame has the game's own corn, haystacks and fences. If the run ends
 * during those seconds, re-stage from the same jump and play a shorter
 * stretch, so the shot is always a live play frame. */
function playTeleported(world, farmer, distance, stageIndex, corn, nearMisses, knifeTimer, hazardTimer, seconds) {
  const stage = () => {
    world.distance = distance;
    world.stageIndex = stageIndex;
    world.cornCollected = corn;
    world.nearMisses = nearMisses;
    world.score = plausibleScore(world);
    world.knifeTimer = knifeTimer;
    world.hazardTimer = hazardTimer;
  };
  stage();
  runForward(world, farmer, seconds, HORIZON_PLAY);
  if (world.over) {
    world.reset();
    farmer.reset();
    farmer.placeBehind(world.turkey.x);
    stage();
    runForward(world, farmer, 2, HORIZON_PLAY);
  }
}

/** Compose the cover frame: the oven ahead of the turkey, a knife falling
 * beside it, and the farmer close behind with a shout. The world has already
 * played a few real seconds, so the corn, haystacks and fences in the frame
 * are the game's own; only the three signature dangers are placed. */
function composeKitchenCover(world, farmer) {
  const turkey = world.turkey;
  // A hit in the last steps would leave a red flash over the frozen frame.
  world.flashTimer = 0;
  // The turkey, mid-jump over the kitchen floor, heading for the oven.
  turkey.x = 520;
  turkey.y = FIELD.groundY - TURKEY.height - 110;
  turkey.vy = 0;
  turkey.onGround = false;
  turkey.hidden = false;
  // The lit oven, right of the turkey, flames up and HOT! above it — and the
  // only oven in the frame, with nothing overlapping it.
  world.hazards = world.hazards.filter((h) => h.kind !== 'oven' && (h.x + h.width < 680 || h.x > 860));
  world.hazards.push({
    kind: 'oven',
    x: 720,
    y: FIELD.groundY - HAZARD.ovenHeight,
    width: HAZARD.ovenWidth,
    height: HAZARD.ovenHeight,
    flame: 1.2,
    passed: false,
  });
  // A carving knife falling just past the turkey, close enough to read as
  // the danger it is dodging.
  world.warnings = [];
  world.knives = [{
    x: 590,
    y: 360,
    width: KNIFE.width,
    height: KNIFE.height,
    vy: KNIFE.fallSpeed + KNIFE.fallSpeedPerStage * 2,
    scored: false,
  }];
  // The farmer, close behind and shouting.
  farmer.x = turkey.x - 180;
  farmer.y = FIELD.groundY - FARMER.height;
  farmer.state = 'chase';
  farmer.spotted = true;
  farmer.shoutTimer = 0.9;
  farmer.lungeTimer = 0;
}

/** Compose the barn frame: the turkey hidden in the haystack while the farmer
 * searches it with a `?`. The "HIDDEN IN THE HAY!" panel is drawn by the HUD
 * itself while the turkey is hidden. */
function composeBarnHidden(world, farmer) {
  const turkey = world.turkey;
  // A hit in the last steps would leave a red flash over the frozen frame.
  world.flashTimer = 0;
  // Nothing may overlap the farmer or the haystack he is searching.
  world.hazards = world.hazards.filter((h) => (h.x + h.width < 320 || h.x > 480) && (h.x + h.width < 520 || h.x > 660));
  // The turkey, hidden in the one haystack at mid-frame.
  turkey.x = 560;
  turkey.y = FIELD.groundY - TURKEY.height;
  turkey.vy = 0;
  turkey.onGround = true;
  turkey.hidden = true;
  turkey.hideX = 560;
  world.haystacks = [{
    x: 550,
    y: FIELD.groundY - HAYSTACK.height,
    width: HAYSTACK.width,
    height: HAYSTACK.height,
  }];
  // The farmer, searching the haystack with a `?`.
  farmer.x = 380;
  farmer.y = FIELD.groundY - FARMER.height;
  farmer.state = 'search';
  farmer.searchTimer = 2.0;
  farmer.suspicion = 0.7;
  farmer.searchTargetX = 560;
  farmer.spotted = false;
  farmer.shoutTimer = 0;
}

/**
 * Set `world` and `farmer` to the named scene and return the screen to draw over
 * it and the best score to show.
 */
export function stageShot(name, world, farmer) {
  world.reset();
  farmer.reset();
  farmer.placeBehind(world.turkey.x);
  if (name !== 'play' && name !== 'kitchen' && name !== 'barn' && name !== 'escaped' && name !== 'caught') {
    // The title idles with the turkey standing and the farmer looming behind it:
    // step the world with no farmer, so the idle scene can never be caught.
    for (let index = 0; index < TITLE_SECONDS / STEP; index += 1) {
      world.step(STEP, 0, false, false, false, null);
    }
    return { screen: SCREEN_TITLE, best: 1250 };
  }
  if (name === 'kitchen') {
    // Jump the run straight into the kitchen, play a few real seconds there,
    // then compose the densest frame: the oven, a falling knife and the
    // shouting farmer in one frame with an honest HUD.
    playTeleported(world, farmer, 980, 2, 6, 3, 0.4, 0.5, KITCHEN_SECONDS);
    composeKitchenCover(world, farmer);
    return { screen: SCREEN_PLAY, best: 1250 };
  }
  if (name === 'barn') {
    // Jump the run into the barn, play a few real seconds there, then catch
    // the turkey hidden in the haystack while the farmer searches it — the
    // barn stage and the hide mechanic in one frame, with an honest HUD.
    playTeleported(world, farmer, 600, 1, 4, 2, 1.2, 0.8, BARN_SECONDS);
    composeBarnHidden(world, farmer);
    return { screen: SCREEN_PLAY, best: 1250 };
  }
  if (name === 'escaped') {
    // The final stretch, from just before the back door: the teleported
    // metres get the score a real run would have earned, so the end screen
    // shows an escape worth 2,000+, not a few hundred.
    world.distance = 1330;
    world.stageIndex = 2;
    world.cornCollected = 8;
    world.nearMisses = 4;
    world.score = plausibleScore(world);
    world.knifeTimer = 3;
    runForward(world, farmer, END_LIMIT_SECONDS, HORIZON_PLAY);
    return { screen: world.escaped ? SCREEN_ESCAPED : SCREEN_PLAY, best: 1250 };
  }
  if (name === 'caught') {
    // A hurried pilot: it jumps far too late and never sprints, so the farmer
    // and the knives catch up with it, as they do with a hurried player.
    runForward(world, farmer, END_LIMIT_SECONDS, HORIZON_CAUGHT, false);
    return { screen: world.over ? SCREEN_CAUGHT : SCREEN_PLAY, best: 1250 };
  }
  runForward(world, farmer, PLAY_SECONDS, HORIZON_PLAY);
  return { screen: SCREEN_PLAY, best: 1250 };
}
