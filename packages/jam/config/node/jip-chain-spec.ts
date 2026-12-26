import { Bytes, BytesBlob } from "@typeberry/bytes";
import { asOpaqueType, isU16, json, WithDebug } from "@typeberry/utils";
import { Bootnode } from "../network.js";

export function parseBootnode(v: string): Bootnode {
  const [name, ipPort] = v.split("@");
  const lastColon = ipPort.lastIndexOf(":");
  if (lastColon === -1) {
    throw new Error(`Invalid bootnode format, expected: <name>@<ip>:<port>, got: "${v}"`);
  }
  const ip = ipPort.slice(0, lastColon);
  const port = ipPort.slice(lastColon + 1);
  if (name === "" || ip === "" || port === "") {
    throw new Error(`Invalid bootnode format, expected: <name>@<ip>:<port>, got: "${v}"`);
  }

  const portNumber = Number.parseInt(port, 10);
  if (!isU16(portNumber)) {
    throw new Error(`Invalid port number: "${port}"`);
  }

  return Bootnode.new(asOpaqueType(name), ip, portNumber);
}

type JipChainSpecJson = {
  bootnodes?: Bootnode[];
  id: string;
  genesis_header: BytesBlob;
  genesis_state: Map<Bytes<31>, BytesBlob>;
};

/**
 * Configuration file for any blockchain network built on the JAM protocol (JIP-4).
 */
export class JipChainSpec extends WithDebug {
  readonly bootnodes?: Bootnode[];
  readonly id: string;
  readonly genesisHeader: BytesBlob;
  readonly genesisState: Map<Bytes<31>, BytesBlob>;

  static fromJson = json.object<JipChainSpecJson, JipChainSpec>(
    {
      bootnodes: json.optional(json.array(json.fromString(parseBootnode))),
      id: "string",
      genesis_header: json.fromString(BytesBlob.parseBlobNoPrefix),
      genesis_state: json.map(
        json.fromString((v) => Bytes.parseBytesNoPrefix(v, 31)),
        json.fromString(BytesBlob.parseBlobNoPrefix),
      ),
    },
    (o) =>
      JipChainSpec.create({
        bootnodes: o.bootnodes,
        id: o.id,
        genesisHeader: o.genesis_header,
        genesisState: o.genesis_state ?? new Map(),
      }),
  );

  static create({
    bootnodes = [],
    id = "",
    genesisHeader = BytesBlob.empty(),
    genesisState = new Map(),
  }: {
    bootnodes?: Bootnode[];
    id?: string;
    genesisHeader?: BytesBlob;
    genesisState?: Map<Bytes<31>, BytesBlob>;
  }) {
    return new JipChainSpec({ bootnodes, id, genesisHeader, genesisState });
  }

  private constructor(data: Pick<JipChainSpec, keyof JipChainSpec>) {
    super();

    this.bootnodes = data.bootnodes;
    this.id = data.id;
    this.genesisHeader = data.genesisHeader;
    this.genesisState = data.genesisState;
  }
}
