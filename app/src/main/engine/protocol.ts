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

/** 处理途中的记录：一步一发，进程中途崩了也留得下最后走到哪。 */
export interface EngineNote { id: number; note: string }

export type Note = (text: string) => void;
