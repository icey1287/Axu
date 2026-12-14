# Desktop transport

`codex_bridge/{config,rpc,rollout}.py` are vendored from [sssn-tech/codex-bridge, 667c5ba](https://github.com/sssn-tech/codex-bridge/tree/667c5ba64ece4eb00bb7bb2c139a9266c330c192/src/codex_bridge) under the included [MIT license](codex_bridge/LICENSE). No pip installation or hook changes are required. The launcher follows the upstream `desktop_live` protocol.

This bridge handles confirmed development, plugin and browser jobs only. Ordinary chat goes through [the separate text-only backend](../server/chat-agents.js). It starts a temporary session with no desktop queue or project association and keeps conversation history in Axu.

For Codex jobs the Desktop owns execution. A temporary app-server creates a persistent named thread and releases it. The Codex binary queues a message, then macOS opens its thread URL. Axu reads the thread's own rollout from the original byte offset and matches the request marker before accepting a final event. It never writes Codex databases, changes project trust, or starts a headless turn. If Desktop needs project trust or permission, approve that in Desktop. An interrupted listener can resume from its saved offset without queuing a second turn.

The transport depends on the installed Desktop's app-server protocol, queue, history schema, and macOS URL registration. Run the integration probe after an upgrade. It creates a visible Desktop conversation.
