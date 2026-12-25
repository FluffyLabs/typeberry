import type { Worker } from "node:worker_threads";
import * as blockAuthorship from "@typeberry/block-authorship";
import { protocol } from "@typeberry/comms-authorship-network";
import type { BlocksDb, SerializedStateDbBackend, StatesDb } from "@typeberry/database";
import * as importer from "@typeberry/importer";
import * as jamNetwork from "@typeberry/jam-network";
import type { SerializedState } from "@typeberry/state-merkleization";
import { Channel, type DirectPort, type DirectWorkerConfig, startSameThread } from "@typeberry/workers-api";
import { type PersistentWorkerConfig, spawnWorker } from "@typeberry/workers-api-node";

export async function spawnImporterWorker(config: PersistentWorkerConfig<importer.ImporterConfig>) {
  const { api, workerFinished } = spawnWorker(
    importer.protocol,
    importer.WORKER,
    config,
    importer.ImporterConfig.Codec,
  );

  return {
    importer: api,
    finish: async () => {
      await api.sendFinish();
      api.destroy();
      await workerFinished;
    },
  };
}

export async function startImporterDirect(
  config: DirectWorkerConfig<importer.ImporterConfig, BlocksDb, StatesDb<SerializedState<SerializedStateDbBackend>>>,
): ReturnType<typeof spawnImporterWorker> {
  const { api, internal } = startSameThread(importer.protocol);

  const importerFinish = importer.main(config, internal);

  return {
    importer: api,
    finish: async () => {
      await api.sendFinish();
      api.destroy();
      await importerFinish;
    },
  };
}

export async function spawnNetworkWorker(config: PersistentWorkerConfig<jamNetwork.NetworkingConfig>) {
  const { api, worker, workerFinished } = spawnWorker(
    jamNetwork.protocol,
    jamNetwork.WORKER,
    config,
    jamNetwork.NetworkingConfig.Codec,
  );

  return {
    network: api,
    worker,
    finish: async () => {
      await api.sendFinish();
      api.destroy();
      await workerFinished;
    },
  };
}

export async function startNetwork(
  config: DirectWorkerConfig<jamNetwork.NetworkingConfig>,
  authorshipPort: DirectPort,
): Promise<Omit<Awaited<ReturnType<typeof spawnNetworkWorker>>, "worker"> & { worker: Worker | null }> {
  const { api, internal } = startSameThread(jamNetwork.protocol);
  const authorshipComms = Channel.rx(protocol, authorshipPort);

  const networkFinish = jamNetwork.main(config, internal, authorshipComms);
  return {
    network: api,
    worker: null,
    finish: async () => {
      await api.sendFinish();
      api.destroy();
      await networkFinish;
      authorshipComms.destroy();
    },
  };
}

export async function spawnBlockGeneratorWorker(config: PersistentWorkerConfig<blockAuthorship.BlockAuthorshipConfig>) {
  const { api, worker, workerFinished } = spawnWorker(
    blockAuthorship.protocol,
    blockAuthorship.WORKER,
    config,
    blockAuthorship.BlockAuthorshipConfig.Codec,
  );

  return {
    generator: api,
    worker,
    finish: async () => {
      await api.sendFinish();
      api.destroy();
      await workerFinished;
    },
  };
}

export async function startBlockGenerator(
  config: DirectWorkerConfig<blockAuthorship.BlockAuthorshipConfig>,
  networkingPort: DirectPort,
): Promise<Omit<Awaited<ReturnType<typeof spawnBlockGeneratorWorker>>, "worker"> & { worker: Worker | null }> {
  const { api, internal } = startSameThread(blockAuthorship.protocol);

  const networkingComms = Channel.tx(protocol, networkingPort);
  const finish = blockAuthorship.main(config, internal, networkingComms);

  return {
    generator: api,
    worker: null,
    finish: async () => {
      await api.sendFinish();
      api.destroy();
      await finish;
      networkingComms.destroy();
    },
  };
}
