// アカウントの画面から使う API の呼び出し（lib/api を通す。13 の 5.4）
import { api, getMe } from "@/lib/api/client";
import { listSongs } from "@/lib/api/songs";

/** A-11 本人確認のやり直し（メールの人）。通ると 10 分間、退会できる */
export async function reauth(password: string): Promise<void> {
  await api.request<void>("/auth/reauth", { method: "POST", body: { password } });
}

/** A-16 退会。曲もアカウントも消え、元に戻せない */
export async function deleteAccount(): Promise<void> {
  await api.request<void>("/me", { method: "DELETE" });
}

/** 消える曲の数 */
export async function countSongs(): Promise<number> {
  return (await listSongs()).songs.length;
}

/**
 * Google での本人確認（A-05、purpose=reauth）へ移る。
 * ページの移動では期限切れのトークンを自動で更新できないので、先に自分の情報を取って更新しておく
 */
export async function goToGoogleReauth(): Promise<void> {
  await getMe();
  // 画面ではなく API（Google へ転送される）なので、Next.js の画面の移動は使えない
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/api/v1/auth/google/start?purpose=reauth");
}
