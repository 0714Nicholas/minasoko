import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'
import { canWriteFromBrowser } from './writes'

// crystal_karma（座標ごとの潜行時間と手放した回数）への出入り口。
// 本番では表を直接読めなくし、座標を 1 つ渡したときだけ、その 1 行を返す関数を通す
// （supabase/migrations/20261210_crystal_karma_private.sql）。
// その SQL を当てる前の DB でも動くように、関数が見つからないときだけ今までどおり表を直接触る。
// SQL を本番に当てて落ち着いたら、この「今までどおり」の分岐は消してよい。

export type Karma = { totalAgeMs: number; totalReleases: number }

// PostgREST が「その関数は無い」と返すときのコード
function isMissingFunction(error: PostgrestError | null): boolean {
  return !!error && (error.code === 'PGRST202' || error.code === '42883')
}

type KarmaRow = { total_age_ms: number | string | null; total_releases: number | string | null }

function toKarma(row: KarmaRow): Karma {
  return { totalAgeMs: Number(row.total_age_ms ?? 0), totalReleases: Number(row.total_releases ?? 0) }
}

// その座標の記録。無ければ null。読めなかったときは error を返す（新しい行を作らないため）
export async function getKarma(
  client: SupabaseClient,
  seed: string
): Promise<{ karma: Karma | null; error: boolean }> {
  const { data, error } = await client.rpc('get_karma', { p_seed: seed })
  if (!error) {
    const rows = (data ?? []) as KarmaRow[]
    return { karma: rows[0] ? toKarma(rows[0]) : null, error: false }
  }
  if (!isMissingFunction(error)) return { karma: null, error: true }

  const legacy = await client
    .from('crystal_karma')
    .select('total_age_ms, total_releases')
    .eq('seed', seed)
    .maybeSingle()
  if (legacy.error) return { karma: null, error: true }
  return { karma: legacy.data ? toKarma(legacy.data as KarmaRow) : null, error: false }
}

// 初めての座標なら 0 の行を作る
export async function ensureKarma(client: SupabaseClient, seed: string): Promise<void> {
  if (!canWriteFromBrowser()) return // 本番のサイトでないときは書き込まない
  const { error } = await client.rpc('ensure_karma', { p_seed: seed })
  if (!isMissingFunction(error)) return
  await client.from('crystal_karma').insert({ seed, total_age_ms: 0, total_releases: 0 })
}

// 累計を保存する。渡さなかった項目は変えない
export async function saveKarma(
  client: SupabaseClient,
  seed: string,
  values: { totalAgeMs?: number; totalReleases?: number }
): Promise<void> {
  if (!canWriteFromBrowser()) return // 本番のサイトでないときは書き込まない
  const { error } = await client.rpc('save_karma', {
    p_seed: seed,
    p_total_age_ms: values.totalAgeMs ?? null,
    p_total_releases: values.totalReleases ?? null,
  })
  if (!isMissingFunction(error)) return

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (values.totalAgeMs != null) patch.total_age_ms = values.totalAgeMs
  if (values.totalReleases != null) patch.total_releases = values.totalReleases
  await client.from('crystal_karma').update(patch).eq('seed', seed)
}

// 座標が一度でも使われたことがあるか（復帰のとき）
export async function karmaExists(client: SupabaseClient, seed: string): Promise<boolean> {
  const { karma, error } = await getKarma(client, seed)
  return !error && karma !== null
}
