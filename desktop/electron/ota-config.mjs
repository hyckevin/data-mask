/**
 * data-mask macOS / Windows 离线客户端 OTA 与 R2 模型源配置
 * 签名私钥由发布方离线安全保管（绝不入库）
 */
export const OTA_ORIGIN = 'https://datamask.aigcto.cc';
export const OTA_MANIFEST_URL = `${OTA_ORIGIN}/ota/manifest.json`;

/** 默认严格离线主动更新（启动与使用全程 0 外连） */
export const DEFAULT_UPDATE_MODE = 'manual';

/** R2 公开模型存储桶（仅在用户主动点击「开启轻快档 / 深度档」时由主进程下载落盘） */
export const MODELS_R2_BASE_URL = 'https://files.aigcto.cc/models';

/** 壳层整包更新统一下载门面（dl.aigcto.cc 自动分流 R2 + 国内备用，按系统自动选包） */
export const SHELL_DOWNLOAD_FALLBACK_URL =
  process.platform === 'win32'
    ? 'https://dl.aigcto.cc/d/data-mask/windows'
    : 'https://dl.aigcto.cc/d/data-mask/macos';

export const TRUSTED_EXTERNAL_PREFIXES = [
  'https://datamask.aigcto.cc/',
  'https://dl.aigcto.cc/',
  'https://files.aigcto.cc/',
];

/** Ed25519 公钥（仅用于客户端验签，安全硬编码） */
export const OTA_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAP0Xrxjx7CZcP6wFBn7F1SaFuiz9iOLi21N4tSw/2bMU=
-----END PUBLIC KEY-----`;
