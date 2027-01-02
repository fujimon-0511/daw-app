"use client";

// D-05 別の画面で更新されています（06 の 7.5）。選ぶまで閉じない
import { dangerButton, dialogButton, Modal } from "@/components/Modal";

type Props = {
  /** サーバーの今の更新番号が分かっていて、上書きできるか */
  canOverwrite: boolean;
  /** 最新の読み込みに失敗した */
  reloadFailed: boolean;
  onReload: () => void;
  onOverwrite: () => void;
};

export function ConflictDialog({ canOverwrite, reloadFailed, onReload, onOverwrite }: Props) {
  return (
    <Modal
      title="別の画面で更新されています"
      onClose={() => {}}
      footer={
        <>
          <button type="button" className={dialogButton} onClick={onReload}>
            最新の内容を読み込む
          </button>
          <button type="button" className={dangerButton} onClick={onOverwrite} disabled={!canOverwrite}>
            この画面の内容で上書きする
          </button>
        </>
      }
    >
      <p>この曲は、別のタブや端末で更新されました。どちらを残しますか？</p>
      <p className="mt-2 text-sm text-ink-sub">「最新の内容を読み込む」と、この画面の変更は消えます。</p>
      {reloadFailed && (
        <p role="alert" className="mt-2 text-sm text-danger-ink">
          読み込めませんでした。もう一度試してください。
        </p>
      )}
    </Modal>
  );
}
