# Hash test vectors

Added in S-07. The API uses the same files.

## metadata-hash.json

Each entry has the order details (`input`), the exact text that is hashed (`canonical`)
and its SHA-256 (`sha256`). To recheck one with any tool, write `canonical` to a file
without a trailing newline and hash it:

```sh
node -e 'const v=require("./metadata-hash.json")[1]; process.stdout.write(v.canonical)' > one-line.txt
sha256sum one-line.txt
```

The `one-line` vector was confirmed on 2027-01-01 with GNU coreutils `sha256sum`
(Git for Windows) and with `node:crypto`; the SDK itself uses WebCrypto.

Rules the vectors show:

- Keys are sorted; whitespace is removed (RFC 8785).
- Text is hashed as written. Accents as one code point and as a base letter plus a
  combining mark give different hashes. Nothing is normalized or trimmed.
- Non-ASCII text, including emoji, stays as UTF-8. Only `"`, `\`, and control
  characters are escaped, as `JSON.stringify` writes them.
- Unknown fields, missing fields and lone surrogates are rejected before hashing.
