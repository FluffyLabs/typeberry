import { Decoder } from "@typeberry/codec";
import { Logger } from "@typeberry/logger";
import { Result } from "@typeberry/utils";

const logger = Logger.new(import.meta.filename, "pvm");

export enum ProgramDecoderError {
  InvalidProgramError = 0,
}

/** Validate and deblob a raw PVM program. https://graypaper.fluffylabs.dev/#/68eaa1f/23f400234701?v=0.6.4 */
export function deblobProgram(
  program: Uint8Array,
): Result<{ code: Uint8Array; jumpTable: Uint32Array }, ProgramDecoderError> {
  try {
    const decoder = Decoder.fromBlob(program);
    const jumpTableLength = decoder.varU32();
    const jumpTableItemLength = decoder.u8();
    const codeLength = decoder.varU32();
    const jumpTableBytes = decoder.bytes(jumpTableLength * jumpTableItemLength).raw;
    const code = new Uint8Array(decoder.bytes(codeLength).raw);
    decoder.bitVecFixLen(codeLength);
    decoder.finish();

    const jumpTable = new Uint32Array(jumpTableLength);
    for (let i = 0; i < jumpTableLength; i++) {
      let value = 0;
      const offset = i * jumpTableItemLength;
      for (let j = 0; j < jumpTableItemLength; j++) {
        if ((value & 0xff00_0000) > 0) {
          value = 0xffff_ffff;
          break;
        }
        value = (value << 8) | jumpTableBytes[offset + jumpTableItemLength - j - 1];
      }
      jumpTable[i] = value;
    }

    return Result.ok({ code, jumpTable });
  } catch (e) {
    logger.error`Invalid program: ${e}`;
    return Result.error(ProgramDecoderError.InvalidProgramError, () => `Program decoder error: ${e}`);
  }
}
