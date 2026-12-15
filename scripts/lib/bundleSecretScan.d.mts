// Type declarations for bundleSecretScan.mjs.
export declare const SENSITIVE_VITE_VAR_RE: RegExp;
export declare const ALLOWLISTED_VITE_VARS: Set<string>;
export declare function selectSensitiveViteVars(env: Record<string, string | undefined>): Record<string, string>;
export declare function findLeakedValues(
  sensitiveVars: Record<string, string>,
  files: ReadonlyArray<{ path: string; content: string }>,
): Array<{ key: string; file: string }>;
