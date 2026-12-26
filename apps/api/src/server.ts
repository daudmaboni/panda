import { ProviderConfigurationError } from '@ride/providers';
import { createPlatform } from './app';
import { ConfigError, loadConfig } from './core/config';

try {
  const config = loadConfig(process.env);
  const platform = await createPlatform(config, process.env);
  const port = await platform.listen();
  platform.context.log('info', 'api listening', { port, mode: config.mode });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void platform.close().then(() => process.exit(0)); });
} catch (err) {
  // Refusing to start is the safe outcome when anything needed for live service is missing.
  console.error(err instanceof ConfigError || err instanceof ProviderConfigurationError ? err.message : err);
  process.exit(1);
}
