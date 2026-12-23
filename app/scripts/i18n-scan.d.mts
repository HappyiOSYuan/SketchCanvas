export interface ScanHit { file: string; line: number; text: string }
export declare const APP_DIR: string;
export declare const CJK: RegExp;
export declare function scan(dirs: string[]): { keys: ScanHit[]; loose: ScanHit[] };
