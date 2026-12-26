/*!
 * 月の満ち欠けの計算は、SunCalc 1.9.0（https://github.com/mourner/suncalc）の式を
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
// 月と太陽の位置は lib/weather/places.ts（誤差は 0.01〜0.03°）。満ち欠けの式は SunCalc のもの。
// 前は月の位置も SunCalc の式で、最大 2.3°（月およそ 4 個分）ずれていた。月と星の並びが合わないので、細かい式に替えた

import { azimuthOf } from './sun'
import { places, type Vec } from './places'
const RAD = Math.PI / 180

/** 赤経・赤緯（ラジアン）と距離（km） */
function toAngles([x, y, z]: Vec): { ra: number; dec: number; dist: number } {
  const dist = Math.hypot(x, y, z)
  return { ra: Math.atan2(y, x), dec: Math.asin(z / dist), dist }
}

/** 月の出・月の入りとみなす高さ（度）。SunCalc と同じ値。地球の中心から見た高さで、海面から見た月の上の縁が水平線にかかるころに当たる */
export const RISE_ALTITUDE = 0.133

/** 場所によらない月の位置：赤経・赤緯（ラジアン）、経度 0 の恒星時（ラジアン）、地球の中心からの距離（km）。地球の中心から見た高さが出せる */
export function moonEquatorial(ms: number): { ra: number; dec: number; dist: number; sidereal: number } {
  const { moon, sidereal } = places(ms)
  return { ...toAngles(moon), sidereal: sidereal * RAD }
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
/** seenFromSurface の逆：海面から見た高さ（ラジアン）を、地球の中心から見た高さにする */
export function seenFromCentre(alt: number, distKm: number): number {
  return alt + Math.asin((EARTH_RADIUS_KM / distKm) * Math.cos(alt))
}

export function moonState(ms: number, lat: number, lon: number): MoonState {
  const at = places(ms)
  const moon = toAngles(at.moon), sun = toAngles(at.sun)
  const here = (at.sidereal + lon) * RAD
  const h = here - moon.ra
  const phi = RAD * lat
  const fromCentre = Math.asin(Math.sin(phi) * Math.sin(moon.dec) + Math.cos(phi) * Math.cos(moon.dec) * Math.cos(h))
  const altitude = seenFromSurface(fromCentre, moon.dist) / RAD

  const elongation = Math.acos(Math.sin(sun.dec) * Math.sin(moon.dec) + Math.cos(sun.dec) * Math.cos(moon.dec) * Math.cos(sun.ra - moon.ra))
  const inc = Math.atan2(sun.dist * Math.sin(elongation), moon.dist - sun.dist * Math.cos(elongation))
  const angle = Math.atan2(
    Math.cos(sun.dec) * Math.sin(sun.ra - moon.ra),
    Math.sin(sun.dec) * Math.cos(moon.dec) - Math.cos(sun.dec) * Math.sin(moon.dec) * Math.cos(sun.ra - moon.ra),
  )
  const illumination = (1 + Math.cos(inc)) / 2
  const phase = 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / Math.PI
  // 黄道の北極（赤経 18 時、赤緯 66.56°）
  const poleRa = 270 * RAD, poleDec = 66.56 * RAD
  const hp = here - poleRa
  const poleAltitude = Math.asin(Math.sin(phi) * Math.sin(poleDec) + Math.cos(phi) * Math.cos(poleDec) * Math.cos(hp)) / RAD
  return {
    altitude, azimuth: azimuthOf(h, phi, moon.dec), illumination, waxing: phase < 0.5,
    poleAltitude, poleAzimuth: azimuthOf(hp, phi, poleDec),
  }
}
