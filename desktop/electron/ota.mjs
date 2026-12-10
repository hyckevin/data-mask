import { createHash, sign, verify } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

const SAFE_REL_PATH = /^[A-Za-z0-9._/-]+$/
const SHA256_RE = /^[a-f0-9]{64}$/i
const MAX_MANIFEST_BYTES = 1024 * 1024 // 1 MB
const MAX_SINGLE_FILE_BYTES = 64 * 1024 * 1024 // 64 MB

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

export function sha256File(filePath) {
  return sha256Buffer(readFileSync(filePath))
}

export function isSafeRelPath(rel) {
  if (typeof rel !== 'string' || !rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) {
    return false
  }
  return SAFE_REL_PATH.test(rel)
}

export function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/**
 * 确定性序列化 manifest（去掉 signature 字段），保证签名与验签字节完全一致。
 */
export function canonicalManifestPayload(manifest) {
  const sortKeys = (val) => {
    if (Array.isArray(val)) return val.map(sortKeys)
    if (val && typeof val === 'object') {
      const out = {}
      for (const k of Object.keys(val).sort()) {
        if (k === 'signature') continue
        out[k] = sortKeys(val[k])
      }
      return out
    }
    return val
  }
  return JSON.stringify(sortKeys(manifest))
}

export function signManifest(manifest, privateKeyPem) {
  const payload = Buffer.from(canonicalManifestPayload(manifest), 'utf8')
  return sign(null, payload, privateKeyPem).toString('base64')
}

export function verifyManifestSignature(manifest, publicKeyPem) {
  if (!manifest || typeof manifest.signature !== 'string' || !manifest.signature) {
    return false
  }
  try {
    const payload = Buffer.from(canonicalManifestPayload(manifest), 'utf8')
    const sig = Buffer.from(manifest.signature, 'base64')
    return verify(null, payload, publicKeyPem, sig)
  } catch {
    return false
  }
}

function writeJsonAtomic(targetPath, obj) {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.tmp`
  writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8')
  renameSync(tmpPath, targetPath)
}

/**
 * 双轨签名自动更新引擎：
 * - Track A（热更新）：文件级 SHA-256 增量复用 + Ed25519 验签 + staging -> live 原子切换 + 坏包自动回滚内置版；
 * - Track B（大版本壳子更新）：检测 shell.version / minShellVersion 并给出可信 .dmg 下载引导；
 * - 与「物理断网」兼容：默认 autoCheckUpdates=false，仅在用户触发或显式开启时访问 trustedOrigin。
 */
export function createOtaManager({
  shellVersion,
  builtinWebDir,
  otaDir,
  manifestUrl,
  filesBaseUrl,
  publicKeyPem,
  trustedOrigin,
  trustedShellPrefixes = [trustedOrigin],
  defaultUpdateMode = 'manual',
  fetchImpl = globalThis.fetch,
  onStatusChange = () => {},
}) {
  const liveDir = join(otaDir, 'live')
  const stagingDir = join(otaDir, 'staging')
  const backupDir = join(otaDir, 'backup')
  const statePath = join(otaDir, 'state.json')

  const builtinManifestPath = join(builtinWebDir, 'builtin-manifest.json')
  let builtinWebHash = ''
  let builtinWebVersion = shellVersion
  if (existsSync(builtinManifestPath)) {
    try {
      const bm = JSON.parse(readFileSync(builtinManifestPath, 'utf8'))
      builtinWebHash = String(bm.webHash || '')
      builtinWebVersion = String(bm.webVersion || shellVersion)
    } catch {
      /* 忽略损坏内置清单，仍可正常使用内置文件 */
    }
  }

  const normalizedDefaultMode = defaultUpdateMode === 'realtime' ? 'realtime' : 'manual'
  let state = {
    baseShellVersion: shellVersion,
    active: false,
    webVersion: builtinWebVersion,
    webHash: builtinWebHash,
    pendingBoot: false,
    bootAttempts: 0,
    autoCheckUpdates: normalizedDefaultMode === 'realtime',
    updateMode: normalizedDefaultMode,
    lastRollbackReason: '',
  }

  const persistState = () => writeJsonAtomic(statePath, state)

  // 初始化状态：处理大版本覆盖清缓存 + 坏包连续启动失败自动回滚
  mkdirSync(otaDir, { recursive: true })
  rmSync(stagingDir, { recursive: true, force: true })
  rmSync(backupDir, { recursive: true, force: true })

  if (existsSync(statePath)) {
    try {
      const loaded = JSON.parse(readFileSync(statePath, 'utf8'))
      const savedMode = loaded.updateMode === 'realtime' || Boolean(loaded.autoCheckUpdates) ? 'realtime' : 'manual'
      const savedAutoCheck = savedMode === 'realtime'
      if (compareSemver(shellVersion, loaded.baseShellVersion || '0.0.0') > 0) {
        // 用户安装了更高版本的新 .dmg：清掉旧版热更缓存，让新版内置资源胜出
        rmSync(liveDir, { recursive: true, force: true })
        state = {
          ...state,
          baseShellVersion: shellVersion,
          active: false,
          webVersion: builtinWebVersion,
          webHash: builtinWebHash,
          autoCheckUpdates: savedAutoCheck,
          updateMode: savedMode,
          lastRollbackReason: '',
        }
        persistState()
      } else {
        state = {
          ...state,
          ...loaded,
          baseShellVersion: shellVersion,
          autoCheckUpdates: savedAutoCheck,
          updateMode: savedMode,
        }
        if (state.active && (!existsSync(join(liveDir, 'index.html')))) {
          state.active = false
          state.pendingBoot = false
          state.bootAttempts = 0
          state.webVersion = builtinWebVersion
          state.webHash = builtinWebHash
          persistState()
        } else if (state.active && state.pendingBoot) {
          state.bootAttempts = (Number(state.bootAttempts) || 0) + 1
          if (state.bootAttempts >= 2) {
            // 连续两次启动均未收到前端健康回执 -> 自动回滚内置版，永不变砖
            rmSync(liveDir, { recursive: true, force: true })
            state.active = false
            state.pendingBoot = false
            state.bootAttempts = 0
            state.webVersion = builtinWebVersion
            state.webHash = builtinWebHash
            state.lastRollbackReason = '检测到新版前端连续启动异常，已自动回退至安装包内置版本。'
          }
          persistState()
        }
      }
    } catch {
      rmSync(liveDir, { recursive: true, force: true })
      persistState()
    }
  } else {
    persistState()
  }

  let busy = false
  let statusPhase = 'idle'
  let statusMessage = ''
  let lastCheckedAt = null
  let pendingManifest = null
  let hotUpdateAvailable = null
  let shellUpdate = null
  let progress = null

  const isTrustedUrl = (u) => typeof u === 'string' && u.startsWith(trustedOrigin)
  const isTrustedShellUrl = (u) =>
    typeof u === 'string' && trustedShellPrefixes.some((prefix) => u.startsWith(prefix))

  const getStatus = () => ({
    shellVersion,
    activeWebVersion: state.active ? state.webVersion : builtinWebVersion,
    activeSource: state.active ? 'ota' : 'builtin',
    updateMode: state.updateMode === 'realtime' ? 'realtime' : 'manual',
    autoCheckUpdates: state.updateMode === 'realtime',
    busy,
    phase: statusPhase,
    message: statusMessage,
    lastCheckedAt,
    lastRollbackReason: state.lastRollbackReason || '',
    progress,
    hotUpdateAvailable,
    shellUpdate,
  })

  const emit = () => {
    try {
      onStatusChange(getStatus())
    } catch {
      /* ignore listener errors */
    }
  }

  const getActiveWebDir = () => {
    if (state.active && existsSync(join(liveDir, 'index.html'))) {
      return liveDir
    }
    return builtinWebDir
  }

  const markHealthy = () => {
    if (state.pendingBoot || state.bootAttempts > 0) {
      state.pendingBoot = false
      state.bootAttempts = 0
      persistState()
      emit()
    }
    return getStatus()
  }

  const setUpdateMode = (mode) => {
    const normalized = mode === 'realtime' ? 'realtime' : 'manual'
    state.updateMode = normalized
    state.autoCheckUpdates = normalized === 'realtime'
    persistState()
    emit()
    return getStatus()
  }

  const setAutoCheck = (enabled) => setUpdateMode(enabled ? 'realtime' : 'manual')

  const findReusableFile = (rel, expectedSha) => {
    if (state.active) {
      const liveCandidate = join(liveDir, rel)
      if (existsSync(liveCandidate) && statSync(liveCandidate).isFile()) {
        if (sha256File(liveCandidate).toLowerCase() === expectedSha) return liveCandidate
      }
    }
    const builtinCandidate = join(builtinWebDir, rel)
    if (existsSync(builtinCandidate) && statSync(builtinCandidate).isFile()) {
      if (sha256File(builtinCandidate).toLowerCase() === expectedSha) return builtinCandidate
    }
    return null
  }

  const checkNow = async ({ autoInstall = false } = {}) => {
    if (busy) return getStatus()
    busy = true
    statusPhase = 'checking'
    statusMessage = '正在连接官网检查更新…'
    emit()

    try {
      const url = `${manifestUrl}${manifestUrl.includes('?') ? '&' : '?'}t=${Date.now()}`
      if (!isTrustedUrl(url)) {
        throw new Error('更新清单地址不在可信域名范围内')
      }
      const res = await fetchImpl(url, { cache: 'no-store' })
      if (!res.ok) throw new Error(`更新服务器响应异常（HTTP ${res.status}）`)
      const rawBuf = Buffer.from(await res.arrayBuffer())
      if (rawBuf.byteLength > MAX_MANIFEST_BYTES) throw new Error('更新清单体积超出安全上限')
      const manifest = JSON.parse(rawBuf.toString('utf8'))

      if (!verifyManifestSignature(manifest, publicKeyPem)) {
        throw new Error('更新清单 Ed25519 数字签名校验未通过，已拒绝加载')
      }

      lastCheckedAt = Date.now()
      pendingManifest = manifest
      hotUpdateAvailable = null
      shellUpdate = null

      // Track B：检查原生壳子版本（或前端要求更高的 minShellVersion）
      const remoteShell = manifest.shell
      if (
        remoteShell &&
        compareSemver(remoteShell.version, shellVersion) > 0 &&
        isTrustedShellUrl(remoteShell.dmgUrl) &&
        SHA256_RE.test(String(remoteShell.dmgSha256 || ''))
      ) {
        shellUpdate = {
          version: String(remoteShell.version),
          dmgUrl: String(remoteShell.dmgUrl),
          dmgSha256: String(remoteShell.dmgSha256).toLowerCase(),
          dmgSize: Number(remoteShell.dmgSize) || 0,
          notes: String(remoteShell.notes || ''),
        }
      }

      // Track A：检查前端文件级增量热更新
      const remoteWeb = manifest.web
      const currentHash = state.active ? state.webHash : builtinWebHash
      if (remoteWeb && Array.isArray(remoteWeb.files) && remoteWeb.files.length > 0 && remoteWeb.hash) {
        const minShell = String(remoteWeb.minShellVersion || '0.0.0')
        const shellCompatible = compareSemver(shellVersion, minShell) >= 0
        const hasDiff = String(remoteWeb.hash).toLowerCase() !== String(currentHash).toLowerCase()
        if (hasDiff && shellCompatible) {
          let downloadCount = 0
          let downloadBytes = 0
          let reuseCount = 0
          for (const f of remoteWeb.files) {
            if (!isSafeRelPath(f.path) || !SHA256_RE.test(String(f.sha256 || ''))) {
              throw new Error(`更新清单包含非法文件路径或哈希：${f.path}`)
            }
            const reused = findReusableFile(f.path, String(f.sha256).toLowerCase())
            if (reused) {
              reuseCount++
            } else {
              downloadCount++
              downloadBytes += Number(f.size) || 0
            }
          }
          hotUpdateAvailable = {
            version: String(remoteWeb.version || shellVersion),
            hash: String(remoteWeb.hash).toLowerCase(),
            notes: String(remoteWeb.notes || ''),
            totalFiles: remoteWeb.files.length,
            downloadFiles: downloadCount,
            reusedFiles: reuseCount,
            downloadBytes,
          }
        }
      }

      if (hotUpdateAvailable) {
        statusPhase = 'available'
        statusMessage = `发现热更新 v${hotUpdateAvailable.version}（增量仅需下载 ${(hotUpdateAvailable.downloadBytes / 1024).toFixed(0)} KB）`
      } else if (shellUpdate) {
        statusPhase = 'shell_available'
        statusMessage = `发现客户端大版本 v${shellUpdate.version}，建议下载新版安装包`
      } else {
        statusPhase = 'up_to_date'
        statusMessage = '当前已是最新版本'
      }

      busy = false
      emit()

      if (autoInstall && hotUpdateAvailable) {
        await installHotUpdate()
      }
      return getStatus()
    } catch (err) {
      busy = false
      statusPhase = 'error'
      statusMessage = err instanceof Error ? err.message : String(err)
      emit()
      return getStatus()
    }
  }

  const installHotUpdate = async () => {
    if (busy) return { ok: false, error: '正在执行其他更新任务' }
    if (!pendingManifest?.web || !hotUpdateAvailable) {
      return { ok: false, error: '当前没有可安装的热更新包，请先检查更新' }
    }
    if (!verifyManifestSignature(pendingManifest, publicKeyPem)) {
      return { ok: false, error: '签名校验失败' }
    }

    const remoteWeb = pendingManifest.web
    busy = true
    statusPhase = 'downloading'
    statusMessage = `正在下载增量更新 v${remoteWeb.version}…`
    const totalToDownload = hotUpdateAvailable.downloadFiles || remoteWeb.files.length
    progress = { completed: 0, total: totalToDownload, bytes: 0 }
    emit()

    rmSync(stagingDir, { recursive: true, force: true })
    mkdirSync(stagingDir, { recursive: true })

    let downloadedFiles = 0
    let reusedFiles = 0
    let downloadedBytes = 0

    try {
      let hasIndex = false
      for (const f of remoteWeb.files) {
        const rel = String(f.path || '')
        const expectedSha = String(f.sha256 || '').toLowerCase()
        if (!isSafeRelPath(rel) || !SHA256_RE.test(expectedSha)) {
          throw new Error(`非法更新条目：${rel}`)
        }
        if (rel === 'index.html') hasIndex = true

        const dest = join(stagingDir, rel)
        mkdirSync(dirname(dest), { recursive: true })

        const reusable = findReusableFile(rel, expectedSha)
        if (reusable) {
          cpSync(reusable, dest)
          reusedFiles++
          continue
        }

        const fileUrl = `${filesBaseUrl}${rel}`
        if (!isTrustedUrl(fileUrl)) {
          throw new Error(`文件下载地址不在可信域名内：${fileUrl}`)
        }
        const res = await fetchImpl(fileUrl, { cache: 'no-store' })
        if (!res.ok) throw new Error(`下载 ${rel} 失败（HTTP ${res.status}）`)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.byteLength > MAX_SINGLE_FILE_BYTES) {
          throw new Error(`文件 ${rel} 体积超出安全上限`)
        }
        const actualSha = sha256Buffer(buf).toLowerCase()
        if (actualSha !== expectedSha) {
          throw new Error(`文件 ${rel} SHA-256 校验失败，已中止更新`)
        }
        writeFileSync(dest, buf)
        downloadedFiles++
        downloadedBytes += buf.byteLength
        progress = { completed: downloadedFiles, total: totalToDownload, bytes: downloadedBytes }
        emit()
      }

      if (!hasIndex || !existsSync(join(stagingDir, 'index.html'))) {
        throw new Error('更新包缺少 index.html，已中止切换')
      }

      // 原子目录切换：live -> backup, staging -> live, state.json 原子落盘
      rmSync(backupDir, { recursive: true, force: true })
      if (existsSync(liveDir)) {
        renameSync(liveDir, backupDir)
      }
      try {
        renameSync(stagingDir, liveDir)
        state = {
          ...state,
          baseShellVersion: shellVersion,
          active: true,
          webVersion: String(remoteWeb.version || shellVersion),
          webHash: String(remoteWeb.hash).toLowerCase(),
          pendingBoot: true,
          bootAttempts: 0,
          lastRollbackReason: '',
        }
        persistState()
        rmSync(backupDir, { recursive: true, force: true })
      } catch (swapErr) {
        rmSync(liveDir, { recursive: true, force: true })
        if (existsSync(backupDir)) renameSync(backupDir, liveDir)
        throw swapErr
      }

      hotUpdateAvailable = null
      progress = null
      busy = false
      statusPhase = 'ready_to_reload'
      statusMessage = `已就绪 v${state.webVersion}（下载 ${downloadedFiles} 个文件 / 复用 ${reusedFiles} 个），点击立即生效`
      emit()
      return {
        ok: true,
        webVersion: state.webVersion,
        downloadedFiles,
        reusedFiles,
        downloadedBytes,
      }
    } catch (err) {
      rmSync(stagingDir, { recursive: true, force: true })
      progress = null
      busy = false
      statusPhase = 'error'
      statusMessage = err instanceof Error ? err.message : String(err)
      emit()
      return { ok: false, error: statusMessage }
    }
  }

  return {
    getActiveWebDir,
    getStatus,
    markHealthy,
    setAutoCheck,
    setUpdateMode,
    checkNow,
    installHotUpdate,
  }
}
