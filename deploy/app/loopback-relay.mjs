import { createConnection, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';

// Docker publishes the container's network address. Forward bytes unchanged,
// including WebSocket upgrades, to the application's loopback listeners.
const addresses = Object.values(networkInterfaces()).flat().filter(
  address => address.family === 'IPv4' && !address.internal,
);
if (addresses.length !== 1) throw new Error('Expected one Docker IPv4 interface');
const address = addresses[0].address;
const ports = [Number(process.env.DSH_WEB_PORT || 3080), Number(process.env.PORT || 8787)];
if (new Set(ports).size !== 2 || ports.some(port => !Number.isInteger(port) || port < 1024 || port > 65535)) {
  throw new Error('Use distinct application ports between 1024 and 65535');
}

for (const port of ports) {
  const relay = createServer({ allowHalfOpen: true }, client => {
    const upstream = createConnection({ host: '127.0.0.1', port, allowHalfOpen: true });
    // A disconnect or refused upstream should only close this connection.
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('close', () => {
      if (!client.readableEnded || !client.writableFinished) upstream.destroy();
    });
    upstream.on('close', () => {
      if (!upstream.readableEnded || !upstream.writableFinished) client.destroy();
    });
    client.pipe(upstream).pipe(client);
  });
  relay.listen({ host: address, port }, () => {
    console.log(`Published container port ${port}`);
  });
}
