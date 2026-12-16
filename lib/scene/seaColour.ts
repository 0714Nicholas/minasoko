// その海の、月ごとの、ふだんの色（docs/rules-draft.md「青」）。scripts/make-seacolour.py が作るファイルを読む。
// 人工衛星で測った、海から出てくる光の割合（Rrs、6 つの波長）と、植物プランクトンの量（クロロフィル）。
// 出典：Ocean Colour Climate Change Initiative dataset, Version 6.0, European Space Agency（2016〜2025 年の月ごとの平均）

/** Rrs を測った波長（nm） */
export const RRS_BANDS = [412, 443, 490, 510, 560, 665]

export type SeaColour = {
  /** 海から出てくる光の割合（sr⁻¹）。RRS_BANDS の順 */
  rrs: number[]
  /** クロロフィル（mg/m³） */
  chlorophyll: number
}

const VALUES = 7
const RECORD_BYTES = 12 * VALUES * 2
const records = new Map<string, Promise<Uint16Array | null>>()
const wholeFiles = new Map<string, ArrayBuffer>()

function slugOf(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

async function fetchRecord(slug: string, index: number): Promise<Uint16Array | null> {
  const start = index * RECORD_BYTES
  let buffer = wholeFiles.get(slug)
  if (!buffer) {
    const res = await fetch(`/seacolour/${slug}.bin`, { headers: { Range: `bytes=${start}-${start + RECORD_BYTES - 1}` } })
    if (!res.ok) return null
    const body = await res.arrayBuffer()
    if (res.status === 206) return body.byteLength === RECORD_BYTES ? read(body, 0) : null
    // Range が効かないときは、1 つの海のファイルを丸ごと受け取って、とっておく
    wholeFiles.set(slug, body)
    buffer = body
  }
  return buffer.byteLength >= start + RECORD_BYTES ? read(buffer, start) : null
}

function read(buffer: ArrayBuffer, offset: number) {
  const view = new DataView(buffer, offset, RECORD_BYTES)
  const out = new Uint16Array(12 * VALUES)
  for (let i = 0; i < out.length; i++) out[i] = view.getUint16(i * 2, true)
  return out
}

/** その海（ports.ts の name）の候補点 index の、month 月（1..12）のふだんの色 */
export async function loadSeaColour(seaName: string, index: number, month: number): Promise<SeaColour | null> {
  const slug = slugOf(seaName)
  const key = `${slug}:${index}`
  let pending = records.get(key)
  if (!pending) {
    pending = fetchRecord(slug, index).catch(() => null)
    records.set(key, pending)
  }
  const record = await pending
  if (!record) return null
  const o = (Math.max(1, Math.min(12, month)) - 1) * VALUES
  return {
    rrs: Array.from(record.slice(o, o + 6), (v) => v / 1e6),
    chlorophyll: record[o + 6] / 1000,
  }
}
