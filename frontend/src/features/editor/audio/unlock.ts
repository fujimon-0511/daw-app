// 音の出口（AudioContext）を、利用者の操作の中で動かす（#73、10 の 2章）。
// Safari は、操作（クリック・キー）の中で、await をはさまずに resume と「音を鳴らす」をしないと、
// 音の出口が止まったままになることがある。そこで、操作のたびにすぐ（同期で）次の 2 つを行う：
// 1. resume を呼ぶ（結果は待たない）
// 2. 長さ 1 サンプルの無音を鳴らす（古い Safari は、何か鳴らさないと動き出さない）

/** unlockAudio が使う AudioContext の部分（テストでは偽物を渡す） */
export type UnlockableContext = Pick<
  BaseAudioContext,
  "state" | "sampleRate" | "destination" | "createBuffer" | "createBufferSource"
> & { resume: () => Promise<void> };

/** 止まっていれば、すぐに動かす。もう動いていれば何もしない。失敗しても投げない */
export function unlockAudio(ctx: UnlockableContext): void {
  if (ctx.state === "running") return;
  try {
    const source = ctx.createBufferSource();
    source.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // 無音を鳴らせなくても resume は試す
  }
  ctx.resume().catch(() => {});
}

/** Tone の部分（テストでは偽物。偽物は rawContext を持たないことがある） */
type ToneLike = {
  getContext: () => { state: string; rawContext?: unknown };
  start: () => Promise<void>;
};

/**
 * Tone の音の出口を、操作の中ですぐ動かす（再生・試聴・最初のクリックやキーで呼ぶ）。
 * Tone.start の結果は待たない（待つかどうかは呼ぶ側が決める）
 */
export function unlockTone(T: ToneLike): void {
  const context = T.getContext();
  if (context.state === "running") return;
  const raw = context.rawContext as UnlockableContext | undefined;
  if (raw) unlockAudio(raw);
  // Tone.start も resume などをするので重なるが、無害。Tone の中の状態をそろえるために呼ぶ
  T.start().catch(() => {});
}
