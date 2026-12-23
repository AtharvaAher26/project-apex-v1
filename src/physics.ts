// Pure, testable vehicle model parameters + drivetrain/tyre maths.
// The Rapier raycast vehicle in main.ts uses these same numbers.

export interface Tuning { grip: number; power: number; suspension: number; brakes: number; }
export const defaultTuning: Tuning = { grip: 1, power: 1, suspension: 1, brakes: 1 };

export const CAR = {
  mass: 1380,               // kg
  wheelRadius: 0.34,        // m
  wheelBase: 2.65,
  trackWidth: 1.58,
  cgHeight: 0.46,
  idleRpm: 900,
  redlineRpm: 7200,
  // 6-speed automatic + reverse. Final drive included in ratios below via finalDrive.
  gearRatios: [3.55, 2.42, 1.78, 1.36, 1.08, 0.88],
  reverseRatio: 3.2,
  finalDrive: 3.55,
  drivetrainEfficiency: 0.88,
  dragCdA: 0.62,            // Cd * frontal area m^2
  rollingResistance: 0.012,
  mu: 1.12,                 // peak tyre friction coefficient (sports tyre, dry)
  brakeForce: 16500,        // N total, before ABS modulation
  maxSteerDeg: 34,
};

export function engineTorque(rpm: number, powerScale = 1): number {
  // 2.0L turbo-ish curve, peak ~430 Nm at 4200 rpm, soft limiter at redline.
  const r = Math.max(CAR.idleRpm, Math.min(rpm, CAR.redlineRpm + 300));
  const x = r / 1000;
  let t = 210 + 95 * x - 11.5 * x * x;           // Nm
  if (r < 1800) t *= 0.72 + 0.28 * (r - CAR.idleRpm) / 900;
  if (r > CAR.redlineRpm) t *= Math.max(0, 1 - (r - CAR.redlineRpm) / 250);
  return Math.max(0, t) * powerScale;
}

export function rpmForSpeed(speedMs: number, gear: number): number {
  if (gear === 0) return CAR.idleRpm;
  const ratio = gear < 0 ? CAR.reverseRatio : CAR.gearRatios[gear - 1];
  const wheelRadS = Math.abs(speedMs) / CAR.wheelRadius;
  const rpm = wheelRadS * ratio * CAR.finalDrive * 60 / (2 * Math.PI);
  return Math.max(CAR.idleRpm, rpm);
}

/** Automatic gearbox: returns next gear (-1 reverse, 0 neutral, 1..6). */
export function autoGear(speedMs: number, gear: number, throttle: number, brakeInput: number, rpm: number): number {
  if (gear < 0) return speedMs > -0.4 && throttle > 0 ? 1 : -1;
  if (gear === 0) return brakeInput > 0.1 && speedMs < 0.4 ? -1 : 1;
  if (rpm > 6900 && gear < 6) return gear + 1;
  // Kickdown / downshift with hysteresis so it does not hunt.
  const lowerRpm = rpmForSpeed(speedMs, gear - 1);
  if (gear > 1 && rpm < 2300 && lowerRpm < 6400) return gear - 1;
  if (gear > 1 && throttle > 0.92 && rpm < 3800 && lowerRpm < 6600) return gear - 1;
  return gear;
}

export function driveForceAtWheels(rpm: number, gear: number, throttle: number, tuning: Tuning): number {
  if (gear === 0 || throttle <= 0) return 0;
  const ratio = gear < 0 ? CAR.reverseRatio : CAR.gearRatios[gear - 1];
  const wheelTorque = engineTorque(rpm, tuning.power) * throttle * ratio * CAR.finalDrive * CAR.drivetrainEfficiency;
  return wheelTorque / CAR.wheelRadius;
}

/** Pacejka-lite longitudinal tyre force from slip ratio, capped by friction circle. */
export function tyreLongitudinalForce(slipRatio: number, loadN: number, mu: number): number {
  const peak = mu * loadN;
  // tanh curve: stiff initially, saturates, slight falloff past peak slip.
  const s = Math.max(-1.5, Math.min(1.5, slipRatio));
  let f = peak * Math.tanh(9 * s);
  if (Math.abs(s) > 0.18) f *= 1 - Math.min(0.22, (Math.abs(s) - 0.18) * 0.35);
  return f;
}

export function tyreLateralForce(slipAngleRad: number, loadN: number, mu: number): number {
  const peak = mu * loadN;
  return -peak * Math.tanh(7.5 * slipAngleRad);
}

/** ABS: reduce brake force when a wheel is about to lock (slip < -0.22). */
export function absBrakeForce(requestedN: number, slipRatio: number, loadN: number, mu: number): number {
  const maxUseful = mu * loadN * 1.02;
  let f = Math.min(requestedN, maxUseful);
  if (slipRatio < -0.22) f *= Math.max(0.25, 1 - (-slipRatio - 0.22) * 2.2);
  return f;
}

export interface LongitudinalResult { time0to100: number; brakeDistance100to0: number; topSpeedKmh: number; gearsUsed: number[]; }

/** 1D simulation using the same drivetrain/tyre caps — used by automated tests. */
export function simulateLongitudinal(tuning: Tuning = defaultTuning): LongitudinalResult {
  const dt = 1 / 240;
  let v = 0, gear = 1, t = 0, time0to100 = -1;
  const gearsUsed = new Set<number>([1]);
  const rearLoad = CAR.mass * 9.81 * 0.54; // RWD, incl. weight transfer approx
  while (t < 60) {
    const rpm = rpmForSpeed(v, gear);
    gear = autoGear(v, gear, 1, 0, rpm); gearsUsed.add(gear);
    let force = driveForceAtWheels(rpmForSpeed(v, gear), gear, 1, tuning);
    force = Math.min(force, CAR.mu * tuning.grip * rearLoad); // traction cap
    force -= 0.5 * 1.225 * CAR.dragCdA * v * v;
    force -= CAR.rollingResistance * CAR.mass * 9.81;
    v += (force / CAR.mass) * dt; t += dt;
    if (time0to100 < 0 && v >= 100 / 3.6) time0to100 = t;
    if (force <= 0 && v > 30) break;
  }
  const topSpeedKmh = v * 3.6;
  // Braking from 100 km/h, all four wheels, ABS at friction limit.
  let bv = 100 / 3.6, dist = 0;
  while (bv > 0.01) {
    const totalLoad = CAR.mass * 9.81;
    const brake = Math.min(CAR.brakeForce * tuning.brakes, CAR.mu * tuning.grip * totalLoad * 0.97);
    const decel = (brake + 0.5 * 1.225 * CAR.dragCdA * bv * bv) / CAR.mass;
    bv -= decel * dt; dist += Math.max(0, bv) * dt;
  }
  return { time0to100, brakeDistance100to0: dist, topSpeedKmh, gearsUsed: [...gearsUsed].sort() };
}
