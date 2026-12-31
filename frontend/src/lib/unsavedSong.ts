// 保存できていない曲データをブラウザ（localStorage）に残す（D-06、09 の 5章、#118）。
// ログインし直したあと・開き直したときに、残したものから保存を続ける。曲ごとに 1 つ
const PREFIX = "daw:unsaved:";
const keyOf = (songId: string) => PREFIX + songId;

export type Backup = { data: unknown; revision: number };

/** 残す。書けない（容量いっぱい・使えない設定）ときは諦める（保存の状態の表示で失敗は分かる） */
export function writeBackup(songId: string, data: unknown, revision: number): void {
  try {
    localStorage.setItem(keyOf(songId), JSON.stringify({ data, revision }));
  } catch {
    // 何もしない
  }
}

/** 残したものを読む。無い・壊れているときは null */
export function readBackup(songId: string): Backup | null {
  try {
    const raw = localStorage.getItem(keyOf(songId));
    if (raw === null) return null;
    const v = JSON.parse(raw) as Partial<Backup>;
    if (typeof v !== "object" || v === null || typeof v.data !== "object" || v.data === null || !Number.isInteger(v.revision)) return null;
    return { data: v.data, revision: v.revision as number };
  } catch {
    return null;
  }
}

export function clearBackup(songId: string): void {
  try {
    localStorage.removeItem(keyOf(songId));
  } catch {
    // 何もしない
  }
}

/** すべての曲の分を消す（退会のとき、#143） */
export function clearAllBackups(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // 何もしない
  }
}
