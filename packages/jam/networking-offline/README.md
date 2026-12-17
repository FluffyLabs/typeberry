# Offline networking

`@typeberry/networking-offline` implements the same message boundaries as the
online JAM networking worker, but replaces peer traffic with a programmatic
controller. It does not import `@typeberry/node`, the online networking
implementation, Node worker utilities, or native cryptographic bindings.

`startOfflineNetworkingWorker(authorshipPort?)` does not spawn an operating
system or Web Worker. The name reflects that it implements the standard
networking-worker protocol in the same thread.

## API surfaces

The returned object deliberately has two sides:

- `network` is the node-facing `NetworkingApi`. A host connects its importer to
  `setOnBlocks` and forwards newly imported headers with `sendNewHeader`.
- `offline` is the caller-facing `OfflineNetworking` controller. It accepts
  blocks and tickets programmatically and exposes the announcements that online
  networking would send to peers.

`authorshipPort` is optional:

- Omit it when running without block authorship: the worker attaches an internal
  peer whose `receivedTickets` handler returns `false`.
- Pass a `Port` when connecting to block authorship (or a custom test harness,
  using `createAuthorshipNetworkingComms(peerPort)`).

Attach announcement listeners before triggering peer or authorship traffic; if
authorship already sent an initial `replaceTicketPool` snapshot before startup
completed, inspect `offline.lastTicketPoolReplacement`.

`submitBlock` and `submitBlocks` confirm protocol delivery, not importer
acceptance. `submitTickets` clones the input batch and signature bytes before
sending and returns authorship's validation decision. `finish()` is idempotent;
submissions reject after shutdown.

## Dependency boundary

Direct subpath imports in this package are intentional. In particular, do not
replace `@typeberry/jam-network/messages.js` with the `@typeberry/jam-network`
barrel without checking the resulting dependency graph, as that barrel exposes
environment-specific networking implementations.

Run the focused checks with:

```sh
npm test -w @typeberry/networking-offline
npm run build -w @typeberry/lib
```
