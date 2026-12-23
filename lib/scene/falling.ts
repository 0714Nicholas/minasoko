import * as THREE from 'three'

// 入口に降る雨と雪の、落ちていく向きと速さ（docs/rules-draft.md「降る雨と雪」）。
// 粒は、落ちる速さと風の速さを足した向きへ、まっすぐ進む。風が強いほど横なぐりになり、
// 向かい風ならこちらへ、追い風なら向こうへ進む。
// 目のまわりに、その向きを軸にした筒を 3 つ置き、粒がその面を流れるように描く（SurfaceView の falling）

/** 筒の半径（m）。近い粒から遠い粒まで */
export const RAIN_LAYERS = [2.5, 5, 10] as const
export const SNOW_LAYERS = [2, 4, 8] as const
/** 筒のまわりの、粒の列の数 */
export const RAIN_COLUMNS = [300, 430, 620] as const
export const SNOW_COLUMNS = [60, 110, 190] as const

/** 目に映る流れの速さは、本当の半分にする（画面がせわしなくならないように。作り手が決めた） */
const PACE = 0.5
/** 目に残る筋の長さにあたる時間（秒） */
const TRAIL = 1 / 80
const WRAP = 1024

/** 雨粒の落ちる速さ（m/s）。雨が強いほど粒が大きく（Laws と Parsons, 1943）、大きい粒ほど速い（Atlas と Ulbrich, 1977） */
export function rainFallSpeed(mmPerHour: number): number {
  const diameter = 1.24 * Math.pow(Math.min(50, Math.max(0.1, mmPerHour)), 0.182)
  return 3.78 * Math.pow(diameter, 0.67)
}
/** 雪の落ちる速さ（m/s）。ふつうの雪片のおおよその値 */
export const SNOW_FALL_SPEED = 1

const DOWN = new THREE.Vector3(0, -1, 0)

export type Falling = {
  /** 見ている向きを、「粒が真下に落ちる」座標に直す */
  frame: THREE.Matrix3
  /** 層ごとの、流れた長さ（コマの数） */
  run: THREE.Vector3
  /** 層ごとの、1 コマの長さ（m） */
  cell: THREE.Vector3
}

export const createFalling = (): Falling => ({ frame: new THREE.Matrix3(), run: new THREE.Vector3(), cell: new THREE.Vector3(1, 1, 1) })

const velocity = new THREE.Vector3()
const turn = new THREE.Quaternion()
const matrix = new THREE.Matrix4()

/** right・ahead：風の速さ（m/s）の、画面の右向きと奥向きの成分 */
export function advanceFalling(f: Falling, kind: 'rain' | 'snow', fallSpeed: number, right: number, ahead: number, delta: number, pace = 1) {
  velocity.set(right, -fallSpeed, ahead)
  const speed = velocity.length()
  turn.setFromUnitVectors(velocity.divideScalar(speed), DOWN)
  f.frame.setFromMatrix4(matrix.makeRotationFromQuaternion(turn))
  const layers = kind === 'rain' ? RAIN_LAYERS : SNOW_LAYERS
  for (let i = 0; i < 3; i++) {
    const cell = kind === 'rain'
      ? 0.25 + layers[i] * 0.16
      : (2 * Math.PI * layers[i]) / SNOW_COLUMNS[i] + speed * TRAIL
    f.cell.setComponent(i, cell)
    f.run.setComponent(i, (f.run.getComponent(i) + (speed * PACE * pace * delta) / cell) % WRAP)
  }
}

const glsl = (v: readonly number[]) => `vec3(${v.map((x) => x.toFixed(1)).join(', ')})`

export const FALLING_GLSL = `
  uniform mat3 uRainFrame;
  uniform vec3 uRainRun;
  uniform vec3 uRainCell;
  uniform mat3 uSnowFrame;
  uniform vec3 uSnowRun;
  uniform vec3 uSnowCell;

  // 筒の面の上の位置。x：まわりの列、y：流れに沿ったコマ。z は、流れの軸からの開き（sin）
  vec3 onTube(vec3 d, float radius, float columns, float cell, float run) {
    float open = max(length(d.xz), 1e-3);
    float column = (atan(d.z, d.x) / 6.2831853 + 0.5) * columns;
    return vec3(column, (radius * -d.y / open) / cell - run, open);
  }

  // 降る雨。明るさを返す
  float rainAt(vec3 dir) {
    vec3 d = uRainFrame * dir;
    vec3 radius = ${glsl(RAIN_LAYERS)}, columns = ${glsl(RAIN_COLUMNS)};
    float sum = 0.0;
    for (int i = 0; i < 3; i++) {
      float k = float(i);
      vec3 q = onTube(d, radius[i], columns[i], uRainCell[i], uRainRun[i]);
      float column = floor(q.x);
      q.y += hash(vec2(column, k)) * 9.0;
      float drop = step(1.0 - uRain * 0.42, hash(vec2(column, mod(floor(q.y), ${WRAP}.0)) + k * 17.0));
      vec2 f = fract(q.xy);
      // 風上や風下の一点に集まるあたりは、遠い粒なので、細かすぎて見えない
      sum += drop * smoothstep(0.5, 0.0, abs(f.x - 0.5) * 3.2) * f.y * (1.0 - f.y) * 4.0 * (1.0 - k * 0.22) * smoothstep(0.10, 0.45, q.z);
    }
    return sum;
  }

  // 降る雪。風が強いと、粒は筋になる
  float snowAt(vec3 dir) {
    vec3 d = uSnowFrame * dir;
    vec3 radius = ${glsl(SNOW_LAYERS)}, columns = ${glsl(SNOW_COLUMNS)};
    float sum = 0.0;
    for (int n = 0; n < 6; n++) {
      // 3 つの筒に、位置をずらした粒を 2 組ずつ。列が並んで見えないようにする
      int i = n - (n / 3) * 3;
      float k = float(n);
      vec3 q = onTube(d, radius[i], columns[i], uSnowCell[i], uSnowRun[i]);
      q.x = mod(q.x + k * 0.37, columns[i]);
      float column = floor(q.x);
      q.y += hash(vec2(column, k + 3.0)) * 9.0;
      vec2 id = vec2(column, mod(floor(q.y), ${WRAP}.0)) + k * 11.0;
      vec2 f = fract(q.xy) - 0.5;
      float size = 6.2831853 * radius[i] / columns[i];
      float tall = uSnowCell[i] / size;   // 1 コマの、幅に対する長さ
      float r = mix(0.05, 0.13, pow(hash(id + 9.0), 2.0));
      f.x -= (hash(id) - 0.5) * 0.56 + sin(uTime * 0.9 + hash(id + 2.0) * 6.2831853) * 0.08 / tall;
      // 粒は、流れた分だけ伸びる。両端は薄い
      float trail = (tall - 1.0) * 0.5;
      f.y = (f.y - (hash(id + 5.0) - 0.5) * 0.6 / tall) * tall;
      float along = max(abs(f.y) - trail * 0.8, 0.0) * q.z;
      float soft = 1.0 - smoothstep(0.0, r * 1.7, length(vec2(f.x, along)));
      sum += soft * soft * step(1.0 - uSnow * 0.34, hash(id + 1.0)) * mix(1.6, 0.9, float(i) * 0.5) / sqrt(tall) * smoothstep(0.15, 0.60, q.z);
    }
    return sum;
  }
`
