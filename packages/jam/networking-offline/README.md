# Offline networking

`@typeberry/networking-offline` provides a browser-safe, callback-based
replacement for online JAM networking. It does not import `@typeberry/node`,
`@typeberry/jamnp-s`, Node worker utilities, or native cryptographic bindings.

## API surfaces

`createOfflineNetworking(handlers?)` returns two sides:

- `network` is the node-facing `OfflineNetworkingNodeApi`. Wire block imports
  via `setOnBlocks`, ticket validation via `setOnReceivedTickets`, and forward
  outgoing headers/tickets via `sendNewHeader`, `sendTickets`, and
  `sendReplaceTicketPool`.
- `offline` is the caller-facing `OfflineNetworking` controller. Submit blocks
  and tickets programmatically and subscribe to `announcedHeaders`,
  `announcedTickets`, and `ticketPoolReplacements`.

When `onReceivedTickets` is omitted, submitted tickets default to rejected
(`false`). `submitTickets` clones the input batch and signature bytes before
invoking the handler, and `finish()` is idempotent and rejects in-flight
ticket submissions.

Run the focused checks with:

```sh
npm test -w @typeberry/networking-offline
npm run build -w @typeberry/lib
```
