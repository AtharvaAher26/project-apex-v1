import { describe, it, expect } from 'vitest';
import { autoGear, engineTorque, rpmForSpeed, simulateLongitudinal, tyreLongitudinalForce, absBrakeForce, CAR } from '../src/physics';

describe('gearbox', () => {
  it('upshifts near redline and never exceeds 6th', () => {
    expect(autoGear(30, 2, 1, 0, 7000)).toBe(3);
    expect(autoGear(70, 6, 1, 0, 7100)).toBe(6);
  });
  it('downshifts at low rpm with hysteresis, kickdown on full throttle', () => {
    expect(autoGear(12, 4, 0.3, 0, 2000)).toBe(3);
    expect(autoGear(25, 5, 1, 0, 3400)).toBe(4);
    expect(autoGear(25, 5, 0.4, 0, 3400)).toBe(5);
  });
  it('reverse engages from standstill brake, exits on throttle', () => {
    expect(autoGear(0, 0, 0, 1, 900)).toBe(-1);
    expect(autoGear(-0.2, -1, 1, 0, 1200)).toBe(1);
  });
  it('rpm rises with speed in a fixed gear', () => {
    expect(rpmForSpeed(20, 2)).toBeGreaterThan(rpmForSpeed(10, 2));
    expect(engineTorque(4200)).toBeGreaterThan(engineTorque(1500));
  });
});

describe('acceleration and braking (Done-means targets)', () => {
  const r = simulateLongitudinal();
  it('0-100 km/h in 4-6 s', () => { expect(r.time0to100).toBeGreaterThanOrEqual(4); expect(r.time0to100).toBeLessThanOrEqual(6); });
  it('braking 100-0 km/h in 35-45 m', () => { expect(r.brakeDistance100to0).toBeGreaterThanOrEqual(35); expect(r.brakeDistance100to0).toBeLessThanOrEqual(45); });
  it('uses multiple gears and reaches plausible top speed', () => {
    expect(r.gearsUsed.length).toBeGreaterThanOrEqual(4);
    expect(r.topSpeedKmh).toBeGreaterThan(210); expect(r.topSpeedKmh).toBeLessThan(300);
  });
});

describe('tyre model', () => {
  it('force saturates near mu*load and ABS prevents lock force', () => {
    const load = 4000;
    expect(Math.abs(tyreLongitudinalForce(0.12, load, CAR.mu))).toBeLessThanOrEqual(CAR.mu * load);
    expect(absBrakeForce(99999, -0.6, load, CAR.mu)).toBeLessThan(absBrakeForce(99999, -0.1, load, CAR.mu));
  });
});
