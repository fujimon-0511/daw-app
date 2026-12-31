import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
};

const variantClasses: Record<NonNullable<Props["variant"]>, string> = {
  primary: "bg-zinc-900 text-white hover:bg-zinc-700",
  secondary: "border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-100",
  // 削除・退会など、取り返しのつかない操作（06 の 3章）
  danger: "bg-red-700 text-white hover:bg-red-800",
};

// どこでも使うボタン。見た目は 06 レイアウトで決めたら合わせる。
export function Button({ variant = "primary", type = "button", className = "", ...rest }: Props) {
  return (
    <button
      type={type}
      className={`rounded px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${variantClasses[variant]} ${className}`}
      {...rest}
    />
  );
}
