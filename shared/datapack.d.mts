/** Types for datapack.mjs (Node only: the factory and the main process). */
export declare const DATAPACK_EXT: '.schooldata'
export interface PackPayload { v: 1; brand: string; app?: string; made: string; plan: Record<string, unknown> }
export declare function encodePack(p: { brand: string; appName: string; plan: unknown }, sign: (bytes: Buffer) => Buffer): string
export declare function parsePack(text: unknown): { payload: PackPayload; signed: Buffer; signature: Buffer } | null
