import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
};

const variantClasses: Record<NonNullable<Props["variant"]>, string> = {
  primary: "border border-transparent bg-brand text-white hover:bg-brand-hover",
  secondary: "border border-control bg-surface text-ink hover:bg-hover",
  // 削除・退会など、取り返しのつかない操作（06 の 3章）
  danger: "border border-transparent bg-danger text-white hover:bg-danger-hover",
};

// どこでも使うボタン。見た目は 06 レイアウトで決めたら合わせる。
export function Button({ variant = "primary", type = "button", className = "", ...rest }: Props) {
  return (
    <button
      type={type}
      className={`${type === "submit" ? "rounded-full" : "rounded-lg"} min-h-10 px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:border disabled:border-line disabled:bg-disabled disabled:text-ink-sub ${variantClasses[variant]} ${className}`}
      {...rest}
    />
  );
}
