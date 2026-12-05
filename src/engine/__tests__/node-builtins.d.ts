declare module 'node:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  const assert: {
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    ok(value: unknown, message?: string): asserts value;
  };
  export default assert;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): { href: string };
}

declare const process: {
  env: Record<string, string | undefined>;
  cwd(): string;
};

declare function require(id: string): unknown;
