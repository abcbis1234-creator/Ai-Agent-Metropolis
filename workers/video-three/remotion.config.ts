import { Config } from '@remotion/cli/config';
import NodePolyfillPlugin from 'node-polyfill-webpack-plugin';
import webpack from 'webpack';

// Handle node: builtin imports (e.g. node:assert) from dependencies:
// strip the node: scheme so bare-name fallbacks (polyfills) apply.
Config.overrideWebpackConfig((currentConfig) => ({
  ...currentConfig,
  module: {
    ...currentConfig.module,
    rules: [
      ...(currentConfig.module?.rules ?? []),
      // Polyfill fallbacks are package directories; allow ESM modules in
      // dependencies to resolve them the same way CommonJS modules do.
      { test: /\.m?js$/, resolve: { fullySpecified: false } },
    ],
  },
  plugins: [
    ...(currentConfig.plugins ?? []),
    new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => {
      resource.request = resource.request.replace(/^node:/, '');
    }),
    new NodePolyfillPlugin(),
  ],
}));

// Default to software WebGL on CPU workers. CLI flags may override this.
Config.setChromiumOpenGlRenderer('swangle');
