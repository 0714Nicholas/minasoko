/*!
 * 太陽と月の位置の計算は、SunCalc 1.9.0（https://github.com/mourner/suncalc）の式を
 * TypeScript に書き移したもの。SunCalc の利用条件（BSD 2条項ライセンス）に従い、全文を残す。
 *
 * Copyright (c) 2014, Vladimir Agafonkin
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without modification, are
 * permitted provided that the following conditions are met:
 *
 *    1. Redistributions of source code must retain the above copyright notice, this list of
 *       conditions and the following disclaimer.
 *
 *    2. Redistributions in binary form must reproduce the above copyright notice, this list
 *       of conditions and the following disclaimer in the documentation and/or other materials
 *       provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
 * COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
 * HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
 * TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 * SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

// その海の空の月：高さと、どれだけ欠けているか。
// 計算は一般的な低精度の天文計算（誤差は 1 度ほど。窓に描くには十分）

import { azimuthOf } from './sun'
const RAD = Math.PI / 180
const DAY_MS = 86_400_000
const J1970 = 2440588
const J2000 = 2451545
const OBLIQUITY = RAD * 23.4397

const toDays = (ms: number) => ms / DAY_MS - 0.5 + J1970 - J2000
const rightAscension = (l: number, b: number) => Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l))
const declination = (l: number, b: number) => Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l))
const siderealTime = (d: number, lw: number) => RAD * (280.16 + 360.9856235 * d) - lw

function sunCoords(d: number) {
  const m = RAD * (357.5291 + 0.98560028 * d)
  const c = RAD * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m))
  const l = m + c + RAD * 102.9372 + Math.PI
  return { dec: declination(l, 0), ra: rightAscension(l, 0) }
}

function moonCoords(d: number) {
  const l0 = RAD * (218.316 + 13.176396 * d)
  const m = RAD * (134.963 + 13.064993 * d)
  const f = RAD * (93.272 + 13.22935 * d)
  const l = l0 + RAD * 6.289 * Math.sin(m)
  const b = RAD * 5.128 * Math.sin(f)
  return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(m) }
}

/** 月の出・月の入りとみなす高さ（度）。SunCalc と同じ値。地球の中心から見た高さで、海面から見た月の上の縁が水平線にかかるころに当たる */
export const RISE_ALTITUDE = 0.133

/** 場所によらない月の位置：赤経・赤緯（ラジアン）、経度 0 の恒星時（ラジアン）、地球の中心からの距離（km）。地球の中心から見た高さが出せる */
export function moonEquatorial(ms: number): { ra: number; dec: number; dist: number; sidereal: number } {
  const d = toDays(ms)
  const moon = moonCoords(d)
  return { ra: moon.ra, dec: moon.dec, dist: moon.dist, sidereal: siderealTime(d, 0) }
}

export type MoonState = {
  /** 海面にいる人から見た高度（度、大気の屈折は入れない）。マイナスなら地平線の下 */
  altitude: number
  /** 方位（度。北から時計回り） */
  azimuth: number
  /** 光っている割合 0..1（0 が新月、1 が満月） */
  illumination: number
  /** 満ちていく途中なら true */
  waxing: boolean
  /** 黄道の北極の高度と方位（度）。月の自転軸はこれと 1.5° しか違わないので、空の上で月の北がどちらを向くかに使う */
  poleAltitude: number
  poleAzimuth: number
}

// 地球の半径（赤道、km）。SunCalc にはない、書き足した計算（seenFromSurface）に使う
const EARTH_RADIUS_KM = 6378.14
/** 地球の中心から見た高さ（ラジアン）を、海面から見た高さにする。月は近いので、水平線のそばでは約 1°（月およそ 2 個分）低く見える */
export function seenFromSurface(alt: number, distKm: number): number {
  return Math.atan2(Math.sin(alt) - EARTH_RADIUS_KM / distKm, Math.cos(alt))
}

export function moonState(ms: number, lat: number, lon: number): MoonState {
  const d = toDays(ms)
  const moon = moonCoords(d)
  const h = siderealTime(d, RAD * -lon) - moon.ra
  const phi = RAD * lat
  const fromCentre = Math.asin(Math.sin(phi) * Math.sin(moon.dec) + Math.cos(phi) * Math.cos(moon.dec) * Math.cos(h))
  const altitude = seenFromSurface(fromCentre, moon.dist) / RAD

  const sun = sunCoords(d)
  const sunDist = 149598000
  const elongation = Math.acos(Math.sin(sun.dec) * Math.sin(moon.dec) + Math.cos(sun.dec) * Math.cos(moon.dec) * Math.cos(sun.ra - moon.ra))
  const inc = Math.atan2(sunDist * Math.sin(elongation), moon.dist - sunDist * Math.cos(elongation))
  const angle = Math.atan2(
    Math.cos(sun.dec) * Math.sin(sun.ra - moon.ra),
    Math.sin(sun.dec) * Math.cos(moon.dec) - Math.cos(sun.dec) * Math.sin(moon.dec) * Math.cos(sun.ra - moon.ra),
  )
  const illumination = (1 + Math.cos(inc)) / 2
  const phase = 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI
  // 黄道の北極（赤経 18 時、赤緯 66.56°）
  const poleRa = 270 * RAD, poleDec = 66.56 * RAD
  const hp = siderealTime(d, RAD * -lon) - poleRa
  const poleAltitude = Math.asin(Math.sin(phi) * Math.sin(poleDec) + Math.cos(phi) * Math.cos(poleDec) * Math.cos(hp)) / RAD
  return {
    altitude, azimuth: azimuthOf(h, phi, moon.dec), illumination, waxing: phase < 0.5,
    poleAltitude, poleAzimuth: azimuthOf(hp, phi, poleDec),
  }
}
