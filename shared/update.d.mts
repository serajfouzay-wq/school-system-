/** Types for update.mjs (Node only). */
export declare const UPDATE_EXT: '.schoolupdate'
export interface UpdateHeader { v: 1; brand: string; app?: string; version: string; platform: string; notes: string; size: number; sha256: string; made: string }
export declare function encodeUpdate(
  h: { brand: string; appName: string; version: string; platform: string; notes?: string },
  installer: Buffer, sign: (bytes: Buffer) => Buffer
): Buffer
export declare function parseUpdate(buf: Buffer): { info: UpdateHeader; signed: Buffer; signature: Buffer; installer: Buffer } | null
export declare function isNewer(candidate: string, current: string): boolean
