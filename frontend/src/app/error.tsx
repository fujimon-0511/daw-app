"use client";

import { Button } from "@/components/Button";

// S-17 の仮の版。リクエストID の表示などは S-17 の Issue で作る（13 の 8.2）。
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">問題が起きました</h1>
      <div>
        <Button onClick={reset}>もう一度ためす</Button>
      </div>
    </main>
  );
}
