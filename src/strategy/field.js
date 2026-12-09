// The 2026 REBUILT field, as a schematic for the match plan drawing (ledger 0046).
// Meters in WPILib blue-origin coordinates, from the team robot code and its
// research notes (FRC-Team-5669-Techmen/2026-5669-Official):
//   field 16.541 x 8.069, hub centers (4.6255, 4.0346) and (11.9155, 4.0346),
//   hub footprint 47 in square (half 0.597): Constants.Aim, from the official
//   2026 welded field layout (apriltag 2026.2.1);
//   alliance zone 4.029 deep (158.6 in, manual 5.3): Constants.Aim;
//   trench opening y 0 to 1.283 (50.34 in) at each side wall, in the hub band:
//   Constants.Aim kTrenchOpeningY;
//   towers 1.251 wide, 1.148 deep, on the alliance wall, blue centered y 3.745,
//   red y 4.324: defense/TowerGuard.java;
//   the bump band y 1.58 to 6.49 beside each hub: 6328 LaunchCalculator
//   nearHubBound, as quoted in docs/PASSING-AND-SOTM-RESEARCH.md.
// It is drawn by us as simple shapes: no FIRST field art is used.
//
// The plan is drawn from OUR side: our wall is always on the left, so a plan
// reads the same whatever color we are (REBUILT is rotationally symmetric,
// as the robot code relies on when it flips autos for red). Points are stored
// as fractions of the field, 0 to 1, in that frame.
export const FIELD = Object.freeze({ length: 16.541, width: 8.069 })
const HUB_X = 4.6255, HUB_Y = 4.0346, HUB_HALF = 0.597, ZONE = 4.029, TRENCH = 1.283
const TOWER_W = 1.251, TOWER_D = 1.148, BUMP_LO = 1.58, BUMP_HI = 6.49

// One side of the field in our frame: x from our wall, y down the screen
// (screen y = width - WPILib y). Mirrored for the far side.
function side(near) {
  const L = FIELD.length, W = FIELD.width
  const x = v => (near ? v : L - v)
  const box = (x0, x1, y0, y1) => ({ x: Math.min(x(x0), x(x1)), y: y0, w: Math.abs(x(x1) - x(x0)), h: y1 - y0 })
  const hub = box(HUB_X - HUB_HALF, HUB_X + HUB_HALF, W - HUB_Y - HUB_HALF, W - HUB_Y + HUB_HALF)
  // Our tower: the blue one when drawn from blue (screen y = W - 3.745), the
  // far tower mirrors it through the field center.
  const ty = near ? W - 3.745 : 3.745
  return {
    zone: box(0, ZONE, 0, W),
    hub,
    trenches: [box(HUB_X - HUB_HALF, HUB_X + HUB_HALF, 0, TRENCH), box(HUB_X - HUB_HALF, HUB_X + HUB_HALF, W - TRENCH, W)],
    bumps: [box(HUB_X - HUB_HALF, HUB_X + HUB_HALF, W - BUMP_HI, W - HUB_Y - HUB_HALF), box(HUB_X - HUB_HALF, HUB_X + HUB_HALF, W - HUB_Y + HUB_HALF, W - BUMP_LO)],
    tower: box(0, TOWER_D, ty - TOWER_W / 2, ty + TOWER_W / 2),
  }
}
export const OURS = Object.freeze(side(true))
export const THEIRS = Object.freeze(side(false))
