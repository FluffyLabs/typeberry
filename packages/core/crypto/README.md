# Crypto entry points

`@typeberry/crypto` is the complete cryptographic implementation. It includes
native/WASM initialization and signing or verification operations.

`@typeberry/crypto/browser.js` is the dependency-light entry point for code
which only needs the encoded key/signature sizes and their opaque TypeScript
types. It has no runtime imports and does not expose cryptographic operations;
`ed25519.ts` and `bandersnatch.ts` re-export these constants and types from
`browser.ts` as the single source of truth.

Browser-facing codecs should import from `@typeberry/crypto/browser.js` rather
than the package root, so merely describing encoded data does not load native
implementations.
