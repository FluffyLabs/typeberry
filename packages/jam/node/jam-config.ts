import type { HeaderHash, TimeSlot } from "@typeberry/block";
import type { Bootnode } from "@typeberry/config";
import type { NodeConfiguration } from "@typeberry/config/node/index.js";
import type { Ed25519SecretSeed } from "@typeberry/crypto/key-derivation.js";
import type { U16 } from "@typeberry/utils";

/** Configuration object for jam node. */
export class JamConfig {
  static new({
    isAuthoring,
    isFastForward,
    nodeName,
    nodeConfig,
    networkConfig = null,
    rpcPort = null,
    ancestry = [],
    devValidatorIndex = null,
  }: {
    isAuthoring?: boolean;
    isFastForward?: boolean;
    nodeName: string;
    nodeConfig: NodeConfiguration;
    networkConfig?: NetworkConfig | null;
    rpcPort?: number | null;
    ancestry?: [HeaderHash, TimeSlot][];
    devValidatorIndex?: U16 | "all" | null;
  }) {
    return new JamConfig(
      isAuthoring ?? false,
      isFastForward ?? false,
      nodeName,
      nodeConfig,
      networkConfig,
      rpcPort,
      ancestry,
      devValidatorIndex,
    );
  }

  private constructor(
    public readonly isAuthoring: boolean,
    public readonly isFastForward: boolean,
    public readonly nodeName: string,
    public readonly node: NodeConfiguration,
    public readonly network: NetworkConfig | null,
    public readonly rpcPort: number | null,
    public readonly ancestry: [HeaderHash, TimeSlot][],
    public readonly devValidatorIndex: U16 | "all" | null,
  ) {}
}

/** Networking configuration. */
export type NetworkConfig = {
  key: Ed25519SecretSeed;
  host: string;
  port: number;
  bootnodes: Bootnode[];
};
