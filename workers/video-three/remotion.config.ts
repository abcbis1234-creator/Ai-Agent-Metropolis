import type { Config } from '@remotion/cli/config';
import NodePolyfillPlugin from 'node-polyfill-webpack-plugin';
import webpack from 'webpack';

// Handle node: builtin imports (e.g. node:assert) from dependencies:
// strip the node: scheme so bare-name fallbacks (polyfills) apply.
export const config: Config = {
  overrideWebpackConfig: (currentConfig) => ({
    ...currentConfig,
    plugins: [
      ...(currentConfig.plugins ?? []),
      new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => {
        resource.request = resource.request.replace(/^node:/, '');
      }),
      new NodePolyfillPlugin(),
    ],
  }),
};
