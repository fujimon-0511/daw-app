// 認証の画面の文言とエラーの変換（15 メッセージ一覧は作らず、ここにまとめる）。画面は HTTP の番号ではなく code で動きを決める
import { ApiError } from "@/lib/api/client";

export type FieldName = "email" | "password" | "displayName";
export type FormError = { message: string; fields: Partial<Record<FieldName, string>> };

const FIELD_REASON: Record<string, string> = {
  REQUIRED: "入力してください",
  TOO_LONG: "長すぎます",
  TOO_SHORT: "短すぎます",
  INVALID_FORMAT: "形が正しくありません",
};

const FIELD_LABEL: Record<FieldName, string> = {
  email: "メールアドレス",
  password: "パスワード",
  displayName: "表示名",
};

const GENERIC = "うまくいきませんでした。時間をおいて、もう一度お試しください。";

/** 表示名を画面で先に確かめる（Go でも同じ決まりで確かめる）。だめなら入力欄に出す文 */
export function validateDisplayName(value: string): string | undefined {
  const name = value.trim();
  if (!name) return "表示名を入力してください";
  if ([...name].length > 30) return "表示名は 30 文字までです";
  return undefined;
}

/** Google ログインの失敗（/login?error=・/settings/delete?error=、14 の 5.4）の文。知らないコードは、ふつうの失敗と同じ文にする */
export function googleErrorMessage(code: string): string {
  switch (code) {
    case "EMAIL_USES_PASSWORD":
      return "このメールアドレスはメールとパスワードで登録されています。メールとパスワードでログインしてください。";
    case "GOOGLE_EMAIL_NOT_VERIFIED":
      return "Google アカウントのメールアドレスの確認が済んでいません。Google で確認してから、もう一度お試しください。";
    case "RATE_LIMITED":
      return "少し時間をおいてから、もう一度お試しください。";
    case "REAUTH_MISMATCH":
      return "別の Google アカウントでログインしました。今お使いの Google アカウントで、もう一度確認してください。";
    default:
      return "Google でのログインができませんでした。もう一度お試しください。";
  }
}

/** API のエラーを、画面に出す文と、入力欄ごとの文にする */
export function toFormError(err: unknown): FormError {
  if (!(err instanceof ApiError)) return { message: GENERIC, fields: {} };
  switch (err.code) {
    case "INVALID_CREDENTIALS":
      // どちらが違うかは教えない（14 の 8章）
      return { message: "メールアドレスかパスワードが違います。", fields: {} };
    case "RATE_LIMITED":
      return { message: "少し時間をおいてから、もう一度お試しください。", fields: {} };
    case "EMAIL_TAKEN":
      return { message: "このメールアドレスは登録済みです。ログインするか、パスワードを再設定してください。", fields: {} };
    case "EMAIL_USES_GOOGLE":
      return {
        message: "このメールアドレスは Google で登録されています。Google でログインしてください。",
        fields: {},
      };
    case "TERMS_VERSION_MISMATCH":
      return { message: "利用規約が新しくなりました。ページを読み込み直して、もう一度お試しください。", fields: {} };
    case "VALIDATION_ERROR": {
      const fields: FormError["fields"] = {};
      for (const d of err.details) {
        if (d.field in FIELD_LABEL) {
          const f = d.field as FieldName;
          fields[f] =
            f === "email" && d.reason === "INVALID_FORMAT"
              ? "メールアドレスの形が正しくありません"
              : `${FIELD_LABEL[f]}：${FIELD_REASON[d.reason] ?? "入力を確かめてください"}`;
        }
      }
      return { message: Object.keys(fields).length ? "" : "入力を確かめてください。", fields };
    }
    default:
      return { message: err.requestId ? `${GENERIC}（問い合わせ番号：${err.requestId}）` : GENERIC, fields: {} };
  }
}
