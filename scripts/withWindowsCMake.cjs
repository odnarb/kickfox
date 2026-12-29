const { withAppBuildGradle } = require('expo/config-plugins');

// Hash long generated C++ object paths before they reach the SDK's Windows Ninja.
module.exports = function withWindowsCMake(config) {
  if (process.platform !== 'win32') return config;
  return withAppBuildGradle(config, (mod) => {
    const gradle = mod.modResults;
    if (!gradle.contents.includes('CMAKE_OBJECT_PATH_MAX')) {
      gradle.contents = gradle.contents.replace(
        'defaultConfig {',
        'defaultConfig {\n        externalNativeBuild { cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=252" } }',
      );
    }
    return mod;
  });
};
