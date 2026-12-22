interface FilterOptions {
  sigmaMeasDeg?: number;
  horizonS?: number;
}
export class IMMKalmanFilter {
  constructor(options: FilterOptions);
  reset(): void;
  stepDetailed(point: readonly [number, number], seconds: number, distanceMm: number): {
    x: number; y: number; tr: { mu0: number; mu1: number; reset: boolean };
  };
}
export class IMMRTSSmoother {
  constructor(options: FilterOptions);
  smoothSequence(points: readonly (readonly [number, number])[], seconds: ArrayLike<number>, distanceMm: ArrayLike<number>): [number, number][];
}
