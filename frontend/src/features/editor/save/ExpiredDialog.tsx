"use client";

// D-06 ログインの期限切れ（06 の 7.6）。選ぶまで閉じない
import { Modal, primaryButton } from "@/components/Modal";

export function ExpiredDialog({ onLogin }: { onLogin: () => void }) {
  return (
    <Modal
      title="ログインの期限が切れました"
      size="small"
      onClose={() => {}}
      footer={
        <button type="button" className={primaryButton} onClick={onLogin}>
          ログインする
        </button>
      }
    >
      <p>編集中の内容はこのブラウザに残っています。もう一度ログインすると保存を続けます。</p>
    </Modal>
  );
}
