declare module 'crypto-browserify' {
  interface Hash {
    update(data: string | Uint8Array, encoding?: string): Hash
    digest(encoding?: string): Buffer
  }
  const crypto: {
    createHash(algorithm: string): Hash
    createHmac(algorithm: string, key: string | Uint8Array): Hash
    createCipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array): unknown
    createDecipheriv(algorithm: string, key: Uint8Array, iv: Uint8Array): unknown
    randomBytes(size: number): Uint8Array
    pbkdf2Sync(password: string | Uint8Array, salt: string | Uint8Array, iterations: number, keylen: number, digest: string): Buffer
  }
  export default crypto
}

declare module 'path-browserify' {
  interface Path {
    dirname(value: string): string
    join(...parts: string[]): string
    resolve(...parts: string[]): string
    basename(value: string): string
    extname(value: string): string
    sep: string
  }
  const path: Path
  export default path
}

declare module 'process' {
  const process: NodeJS.Process
  export default process
}
