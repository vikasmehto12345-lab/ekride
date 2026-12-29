import http from 'node:http';
import { createApp } from './app';

const { app, context, attachWebSocket, close } = createApp();
const server = http.createServer(app);
const wss = attachWebSocket(server);

server.listen(context.config.port, context.config.host, () => {
  console.log(
    `[ekride-api] Listening on http://${context.config.host}:${context.config.port} (WS /tracking/:booking_id, env=${context.config.nodeEnv})`
  );
});

function shutdown(signal: string): void {
  console.log(`[ekride-api] Received ${signal}, shutting down...`);
  wss.close(() => {
    server.close(() => {
      close();
      process.exit(0);
    });
  });
  setTimeout(() => {
    close();
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
