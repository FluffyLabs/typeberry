import { AUTHORSHIP_NETWORK_PORT, protocol as networkProtocol } from "@typeberry/comms-authorship-network";
import { Channel } from "@typeberry/workers-api";
import { initWorker } from "@typeberry/workers-api-node";
import { main } from "./main.js";
import { BlockAuthorshipConfig, protocol as mainProtocol } from "./protocol.js";

const { config, comms } = await initWorker(mainProtocol, BlockAuthorshipConfig.Codec);

const port = config.ports.get(AUTHORSHIP_NETWORK_PORT);
if (port === undefined) {
  throw new Error("Network port not found in config");
}
const networkingComms = Channel.tx(networkProtocol, port);
await main(config, comms, networkingComms);
