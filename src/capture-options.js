const encoderOptions = {
  '-preset': /^[a-z0-9_-]{1,24}$/i,
  '-tune': /^[a-z0-9_,+-]{1,48}$/i,
  '-profile:v': /^[a-z0-9_-]{1,24}$/i,
  '-level:v': /^\d{1,3}(?:\.\d)?$/,
  '-g': /^\d{1,6}$/,
  '-bf': /^\d{1,2}$/,
  '-threads': /^\d{1,3}$/,
  '-maxrate': /^\d{1,8}[kKmM]?$/,
  '-bufsize': /^\d{1,8}[kKmM]?$/,
  '-b:v': /^\d{1,8}[kKmM]?$/,
};
const launchFlags = new Set(['-console', '-noborder', '-fullscreen', '-nojoy', '-high']);

function ffmpegOptions(value = '') {
  if (typeof value !== 'string' || value.length > 1024) throw new Error('Invalid FFmpeg output options.');
  const args = value.match(/\S+/g) || [];
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index].toLowerCase();
    if (!Object.hasOwn(encoderOptions, name) || !encoderOptions[name].test(args[index + 1] ?? '')) {
      throw new Error(`Unsupported FFmpeg option: ${args[index]}. Use preset, tune, profile, level, GOP, B-frames, threads or bitrate controls.`);
    }
    args[index] = name;
  }
  return args;
}

function cs2LaunchOptions(value = '') {
  if (typeof value !== 'string' || value.length > 512) throw new Error('Invalid CS2 launch options.');
  const args = value.match(/\S+/g) || [];
  for (let index = 0; index < args.length; index++) {
    const flag = args[index].toLowerCase();
    args[index] = flag;
    if (launchFlags.has(flag)) continue;
    if (flag === '+exec') {
      if (!/^[a-z0-9_][a-z0-9_.-]*\.cfg$/i.test(args[index + 1] ?? '')) {
        throw new Error('Use +exec with a .cfg filename in the CS2 cfg folder, for example +exec a.cfg.');
      }
      index++;
      continue;
    }
    if ((flag === '-refresh' || flag === '-freq') && /^[1-9]\d{1,2}$/.test(args[index + 1] ?? '')) {
      index++;
      continue;
    }
    throw new Error(`Unsupported CS2 launch option: ${flag}.`);
  }
  return args;
}

const colorOptions = {
  skyColor: 'mirv_sky color',
  cloudColor: 'mirv_sky clouds color',
  ctSmokeColor: 'mirv_colors smokes ct',
  tSmokeColor: 'mirv_colors smokes t',
  ctXrayColor: 'mirv_colors glow ct',
  tXrayColor: 'mirv_colors glow t',
};
const rgb = color => color.slice(1).match(/../g).map(hex => parseInt(hex, 16)).join(' ');
const skyboxMaterial = /^materials\/skybox\/[a-z0-9_/-]+\.vmat_c$/;
const appearanceKeys = [...Object.keys(colorOptions), 'nearDof', 'skybox', 'surface', 'precipitation', 'weatherIntensity', 'weatherDistance', 'killfeedStyle'];
const noticeColors = ['t', 'ct', 'background', 'backgroundLocal', 'border'];

function validKillfeedStyle(style) {
  if (style === undefined || style === null) return true;
  return typeof style === 'object' && !Array.isArray(style) && Object.keys(style).length === 7 &&
    typeof style.noBlur === 'boolean' && typeof style.noShadow === 'boolean' &&
    noticeColors.every(key => typeof style[key] === 'string' &&
      (key === 't' || key === 'ct' ? /^#[0-9a-f]{6}$/i : /^#[0-9a-f]{8}$/i).test(style[key]));
}

function validAppearance(options) {
  return validKillfeedStyle(options.killfeedStyle) && Object.keys(colorOptions).every(key =>
    options[key] === undefined || (typeof options[key] === 'string' && /^#[0-9a-f]{6}$/i.test(options[key]))) &&
    (options.nearDof === undefined || typeof options.nearDof === 'boolean') &&
    (options.surface === undefined || ['default', 'wet', 'frost'].includes(options.surface)) &&
    (options.precipitation === undefined || ['off', 'rain', 'snow'].includes(options.precipitation)) &&
    (options.weatherIntensity === undefined || (Number.isInteger(options.weatherIntensity) &&
      options.weatherIntensity >= 0 && options.weatherIntensity <= 200)) &&
    (options.weatherDistance === undefined || (Number.isInteger(options.weatherDistance) &&
      options.weatherDistance >= 175 && options.weatherDistance <= 1000)) &&
    (options.skybox === undefined || options.skybox === 'default' ||
      (typeof options.skybox === 'string' && options.skybox.length <= 240 && skyboxMaterial.test(options.skybox)));
}

function appearanceCommands(appearance) {
  const commands = [];
  const reset = [];
  const style = appearance.killfeedStyle;
  if (style) {
    for (const key of noticeColors) {
      const command = 'mirv_deathmsg colors ' + key;
      commands.push(command + ' ' + rgb(style[key].length === 7 ? style[key] + 'ff' : style[key]));
      reset.push(command + ' default');
    }
  }
  if (appearance.skybox && appearance.skybox !== 'default') {
    commands.push(`mirv_sky material "${appearance.skybox}"`);
    reset.unshift('mirv_sky material default');
  }
  for (const [key, command] of Object.entries(colorOptions)) {
    if (appearance[key] === undefined) continue;
    const alpha = key === 'skyColor' || key.endsWith('XrayColor') ? ' 255' : '';
    commands.push(`${command} ${rgb(appearance[key])}${alpha}`);
    reset.push(`${command} default`);
  }
  return { commands, reset };
}

module.exports = { ffmpegOptions, cs2LaunchOptions, validAppearance, appearanceCommands, appearanceKeys, skyboxMaterial };
