import { AUTHORSHIP_NETWORK_PORT, protocol as authorshipProtocol } from "@typeberry/comms-authorship-network";
import { Channel } from "@typeberry/workers-api";
import { initWorker } from "@typeberry/workers-api-node";
import { main } from "./main.js";
import { protocol as mainProtocol, NetworkingConfig } from "./protocol.js";

const { config, comms } = await initWorker(mainProtocol, NetworkingConfig.Codec);

const port = config.ports.get(AUTHORSHIP_NETWORK_PORT);
if (port === undefined) {
  throw new Error("Authorship network port not found in config");
}

const networkingComms = Channel.rx(authorshipProtocol, port);
await main(config, comms, networkingComms);
