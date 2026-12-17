'use client'

import { useState, useEffect } from 'react'
import { generateFathomCoordinate, isValidFathomCoordinate } from '@/lib/identity/coordinates'

const SEED_KEY = 'fathom:self-id'

// localStorage はプライベートモード等で例外を投げることがあるので必ず try で包む
function readStoredSeed(): string | null {
  try { return window.localStorage.getItem(SEED_KEY) } catch { return null }
}

function writeStoredSeed(seed: string): boolean {
  try {
    window.localStorage.setItem(SEED_KEY, seed)
    return true
  } catch {
    return false
  }
}

// 匿名の座標。この端末にだけ残し、潜航の記録（検証用の数字）と通知の登録にだけ使う。画面には出さない
export function useSelfSeed() {
  const [seed, setSeed] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    const storedSeed = readStoredSeed()

    if (storedSeed && isValidFathomCoordinate(storedSeed)) {
      setSeed(storedSeed)
    } else {
      const nextCoordinate = generateFathomCoordinate()
      writeStoredSeed(nextCoordinate)
      setSeed(nextCoordinate)
    }
    setIsLoading(false)
  }, [])

  return { seed, isLoading }
}
