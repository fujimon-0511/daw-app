// 認証の画面から使う API の呼び出し（lib/api を通す。13 の 5.4）
import { api, type AuthUser, type Me } from "@/lib/api/client";

export { getMe, logout } from "@/lib/api/client";
export type { AuthUser };

/** A-02 メール・パスワードでログイン */
export function login(email: string, password: string): Promise<AuthUser> {
  return api.request<AuthUser>("/auth/login", { method: "POST", body: { email, password } });
}

export type RegisterInput = {
  email: string;
  password: string;
  displayName: string;
  /** 同意した利用規約の版 */
  termsVersion: string;
};

/** A-01 メールで新規登録（そのままログインした状態になる） */
export function register(input: RegisterInput): Promise<AuthUser> {
  return api.request<AuthUser>("/auth/register", { method: "POST", body: input });
}

/**
 * A-15 規約の今の版に同意する（同意したあとの自分の情報が返る）。
 * displayName は、Google で初めて来た人が直した表示名（14 の 2.2）
 */
export async function agreeToTerms(termsVersion: string, displayName?: string): Promise<void> {
  await api.request<Me>("/me/terms-agreement", { method: "POST", body: { termsVersion, displayName } });
}

/** A-07 確認メールのトークンを確かめ、確認済みにしてログインする（確認した人に切り替わる） */
export function verifyEmail(token: string): Promise<AuthUser> {
  return api.request<AuthUser>("/auth/email/verify", { method: "POST", body: { token } });
}

/** A-08 確認メールを再送する（ログイン中の人の自分のアドレスへ）。確認済みなら alreadyVerified が true */
export function resendVerification(): Promise<{ alreadyVerified: boolean }> {
  return api.request<{ alreadyVerified: boolean }>("/auth/email/verify/resend", { method: "POST" });
}

/** A-09 パスワード再設定のメールを送る（登録の有無にかかわらず、いつも成功する） */
export async function forgotPassword(email: string): Promise<void> {
  await api.request<void>("/auth/password/forgot", { method: "POST", body: { email } });
}

/** A-10 新しいパスワードを設定する（すべての端末がログアウトされる） */
export async function resetPassword(token: string, password: string): Promise<void> {
  await api.request<void>("/auth/password/reset", { method: "POST", body: { token, password } });
}
