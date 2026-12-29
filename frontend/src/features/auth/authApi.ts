// 認証の画面から使う API の呼び出し（lib/api を通す。13 の 5.4）
import { api, type AuthUser } from "@/lib/api/client";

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
 * A-15 規約の今の版に同意する。
 * ※ Go 側はまだ無い（Issue で追う）。openapi.yaml に入るまで、型はここで持つ
 */
export async function agreeToTerms(termsVersion: string): Promise<void> {
  await api.request<unknown>("/me/terms-agreement", { method: "POST", body: { termsVersion } });
}
