/** 拆图放在 Worker 里算，大图不卡界面。一张图一个 Worker，算完由发起方结束。 */
import { decodeSheet, splitDecoded } from './sheet';
import type { SheetWork } from './sheet';

export type SheetReply = { ok: true; work: SheetWork | null } | { ok: false; message: string };

const scope = self as unknown as {
  onmessage: (e: MessageEvent<Uint8Array>) => void;
  postMessage: (m: SheetReply, transfer: Transferable[]) => void;
};

scope.onmessage = async (e) => {
  try {
    const work = await splitDecoded(await decodeSheet(e.data));
    const transfer = work ? [...new Set([work.bitmap, work.clean])] : [];
    scope.postMessage({ ok: true, work }, transfer);
  } catch (err) {
    scope.postMessage({ ok: false, message: String(err) }, []);
  }
};
