// Authorization happens before subscription. Each order has one sampler per
// API process. Slow connections and token deadlines are handled independently.
export function createTracker(readOrder) {
  const channels = new Map();
  function subscribe(id, stream, expiresAt) {
    let channel = channels.get(id);
    if (!channel) {
      const clients = new Set();
      const timer = setInterval(() => publish(id, clients), 500);
      channel = { clients, timer };
      channels.set(id, channel);
    }
    const client = { stream, expiresAt, previous: null, lastSent: 0 };
    channel.clients.add(client);
    stream.once("close", () => {
      channel.clients.delete(client);
      if (!channel.clients.size) {
        clearInterval(channel.timer);
        channels.delete(id);
      }
    });
    publish(id, [client]);
  }
  function publish(id, clients) {
    let order, data;
    for (const client of clients) {
      const { stream, expiresAt } = client;
      if (stream.destroyed || stream.writableEnded) continue;
      if (Date.now() >= expiresAt) {
        stream.end();
        continue;
      }
      if (stream.writableNeedDrain) continue;
      try {
        if (!order) {
          order = readOrder(id);
          data = JSON.stringify(order);
        }
        if (!order || Date.now() >= expiresAt) {
          stream.end();
          continue;
        }
        if (data !== client.previous) {
          stream.write("data: " + data + "\n\n");
          client.previous = data;
          client.lastSent = Date.now();
        } else if (Date.now() - client.lastSent >= 15000) {
          stream.write(": heartbeat\n\n");
          client.lastSent = Date.now();
        }
        if (order.status === "DELIVERED" || order.status === "CANCELLED")
          stream.end();
      } catch (err) {
        console.error("Tracking update failed", err);
        stream.destroy();
      }
    }
  }
  return subscribe;
}
