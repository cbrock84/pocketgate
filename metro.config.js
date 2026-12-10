// Learn more https://docs.expo.dev/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

/**
 * MathJax (1.2 math) reaches its default font through a package "imports"
 * alias ("#default-font/…"), which Metro does not read. Map that one alias to
 * the font package; anything else resolves as usual.
 */
const MATHJAX_ALIASES = { '#default-font/': '@mathjax/mathjax-newcm-font/js/' };
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  for (const [alias, target] of Object.entries(MATHJAX_ALIASES)) {
    if (moduleName.startsWith(alias) && context.originModulePath.includes('@mathjax')) {
      return context.resolveRequest(context, target + moduleName.slice(alias.length), platform);
    }
  }
  return upstream ? upstream(context, moduleName, platform) : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
