// Starts one API process on 127.0.0.1 and shuts it down gracefully:
// open transactions are rolled back and connections closed before exit.
export function serve(name, api, port) {
  const server = api.app.listen(port, '127.0.0.1', () => {
    console.log(`[${name}] listening on http://127.0.0.1:${port}`);
  });
  server.on('error', (err) => {
    console.error(`[${name}] cannot start: ${err.message}`);
    process.exit(1);
  });

  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[${name}] ${signal} received: rolling back open transactions and closing connections...`);
    server.close();
    try {
      await api.close();
      console.log(`[${name}] stopped cleanly`);
      process.exit(0);
    } catch (err) {
      console.error(`[${name}] shutdown error: ${err.message}`);
      process.exit(1);
    }
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  return server;
}
