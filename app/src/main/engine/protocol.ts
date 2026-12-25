import type { Bitmap } from './image';
import type { EngineLine } from './ocrCore';

export type EngineRequest =
  | { kind: 'ocr'; modelDir: string; image: Bitmap }
  | { kind: 'pdf'; data: Uint8Array; maxPages: number };

export type EngineResult<R extends EngineRequest = EngineRequest> = R extends { kind: 'ocr' }
  ? EngineLine[]
  : { pages: Uint8Array[]; total: number } | null;

/** result 为 null 表示失败 */
export interface EngineReply { id: number; result: unknown }
