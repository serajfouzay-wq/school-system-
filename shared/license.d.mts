/** Types for license.mjs, which is plain JavaScript so the workshop (run by
 *  node) and the app (bundled by vite) share one definition. */

export interface LicensePayload {
  v: 1 | 2
  /** The build this licence is for: brands/<id>.json. */
  brand: string
  /** Shown to the school, so they can see whose copy it is. */
  school: string
  /** Version 1: computers by short code (formatMachineCode). */
  machines?: string[]
  /** Version 2: computers by their four hardware hashes. */
  devices?: Array<Partial<DeviceHashes> & { k?: string }>
  /** YYYY-MM-DD after which the licence stops working; absent for no limit. */
  expires?: string | null
  /** YYYY-MM-DD. */
  issued: string
}

export declare const LICENSE_PREFIX: 'SSL1'
export declare function formatMachineCode(bytes: Uint8Array): string
export declare function normaliseMachineCode(input: unknown): string | null
export declare function parseMachineCodes(text: unknown): { codes: string[]; bad: string[] }
export declare function encodePayload(payload: LicensePayload): string
export declare function joinLicense(encodedPayload: string, signature: Uint8Array): string
export declare function extractLicense(text: unknown): string | null
export declare function parseLicense(
  text: unknown
): { payload: Partial<LicensePayload>; signed: Buffer; signature: Buffer } | null

/* Version 2: devices and activation codes */
export interface DeviceHashes { g: string; c: string; m: string; d: string }
export declare const ACTIVATION_PREFIX: 'SSA1'
export declare const LICENSE_EXT: '.schoollicense'
export declare const ACTIVATION_EXT: '.schoolactivation'
export declare const DEVICE_PARTS: ['g', 'c', 'm', 'd']
export declare function encodeActivation(a: { brand: string; app: string; code: string; device: DeviceHashes }): string
export declare function parseActivation(
  text: unknown
): { ok: true; brand: string; app: string; code: string; device: DeviceHashes } | { ok: false; reason: 'missing' | 'damaged' }
export declare function matchDevice(licensed: Partial<DeviceHashes> | null | undefined, current: DeviceHashes | null | undefined): boolean
export declare function normaliseReading(raw: unknown): string
export declare function parseComputerList(text: unknown): { activations: string[]; codes: string[]; bad: string[] }
