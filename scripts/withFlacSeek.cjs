const { withProjectBuildGradle } = require('expo/config-plugins');

module.exports = function withFlacSeek(config) {
  return withProjectBuildGradle(config, (mod) => {
    const gradle = mod.modResults;
    const apply = 'apply from: "../scripts/flac-seek.gradle"';
    if (gradle.contents.includes(apply)) return mod;
    const marker = 'apply plugin: "expo-root-project"';
    if (!gradle.contents.includes(marker)) {
      throw new Error('Update the Kickfox FLAC seek hook for this Expo template.');
    }
    gradle.contents = gradle.contents.replace(marker, apply + '\n' + marker);
    return mod;
  });
};
