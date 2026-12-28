/** Work around a Safari 17.1 compiler bug in the verified ONNX Runtime binary.
 *
 * ONNX Runtime's hash tables read a 16-bit seed as
 *   i64.load16_s offset; i64.const 0xffffffff; i64.and
 * Once Safari optimizes that code it leaves the upper 32 bits set for a negative
 * seed. Lookups then miss, and every later run fails with "Could not find OrtValue".
 * The replacement gives the same value in the same number of bytes:
 *   i32.load16_u offset; i32.extend16_s; i64.extend_i32_u; nop × 5
 *
 * Call this only on bytes that passed the digest check. It edits them in place
 * and returns the number of sites changed. Safe to repeat. */
export function avoidSignedSeedLoads(wasm: ArrayBuffer): number {
  const bytes = new Uint8Array(wasm);
  const mask = [0x42, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x83]; // i64.const 0xffffffff; i64.and
  let changed = 0;
  for (let at = bytes.indexOf(0x32); at >= 0; at = bytes.indexOf(0x32, at + 1)) { // i64.load16_s
    if (bytes[at + 1]! > 1) continue; // alignment of a 16-bit load
    let end = at + 2;
    while (bytes[end]! & 0x80) end++; // LEB128 offset
    end++;
    if (!mask.every((byte, i) => bytes[end + i] === byte)) continue;
    bytes[at] = 0x2f;
    bytes.set([0xc1, 0xad, 1, 1, 1, 1, 1], end);
    changed++;
  }
  return changed;
}
