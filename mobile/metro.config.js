// Metro config: lets the app import the shared trip logic in ../src/core,
// and adds what expo-sqlite needs on web (wasm + cross-origin isolation headers).
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const core = path.resolve(__dirname, '../src/core');

config.watchFolders = [core];
config.resolver.extraNodeModules = { '@core': core };
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
config.resolver.assetExts.push('wasm');
config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  middleware(req, res, next);
};

module.exports = config;
