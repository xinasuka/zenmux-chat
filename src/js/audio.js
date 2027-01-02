// js/audio.js
// 统一端侧语音录制、VAD 智能静音切除与 WAV 编码传输引擎
// 1. 基于 Web Audio API 捕获硬件麦克风并自适应重采样为 16,000 Hz 单声道。
// 2. 内置强制启用本地 VAD（自适应底噪学习 + 250ms 前置环形缓冲 + 800ms 静音悬挂倒计时）。
// 3. 纯原生 JavaScript 零依赖生成 16-Bit Linear PCM RIFF/WAV 二进制并编码为 Base64。
// 4. 将切除静音后的有效语音载荷分发至 /api/audio 边缘网关完成云端 ASR 识别。

import { state, el, LS, DEFAULT_ASR_MODEL } from './state.js';
import { sileroVAD } from './vad-onnx.js';
import { t } from './i18n.js';

/**
 * 将任意输入采样率的高精度 Float32Array 缓冲区线性下采样至 16,000 Hz 单声道
 */
export function downsampleTo16k(buffer, sampleRate) {
  if (sampleRate === 16000) return buffer;
  const ratio = sampleRate / 16000;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : buffer[offsetBuffer];
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

/**
 * 将 16kHz Float32Array 样本序列封装为合规的 44 字节 RIFF/WAV (16-bit Linear PCM) ArrayBuffer
 */
export function encodeWAV(samples, sampleRate = 16000) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  function writeString(view, offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  // RIFF chunk descriptor
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, 'WAVE');

  // fmt sub-chunk
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);             // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true);              // AudioFormat (1 = Linear PCM)
  view.setUint16(22, 1, true);              // NumChannels (1 = Mono)
  view.setUint32(24, sampleRate, true);     // SampleRate (16000)
  view.setUint32(28, sampleRate * 2, true); // ByteRate (16000 * 1 * 2 = 32000)
  view.setUint16(32, 2, true);              // BlockAlign (1 * 2 = 2)
  view.setUint16(34, 16, true);             // BitsPerSample (16-bit)

  // data sub-chunk
  writeString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  // 写入 16-bit 有符号 PCM 数据
  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return buffer;
}

/**
 * 将 ArrayBuffer 快速转换为 Base64 字符串（分块规避参数栈溢出）
 */
export function bufferToBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let binary = '';
  const len = bytes.byteLength;
  const chunkSize = 8192;
  for (let i = 0; i < len; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const ASR_NETWORK_ERR_RE = /failed to fetch|load failed|networkerror|network error/i;

function makeAbortError() {
  const err = new Error('Transcription cancelled');
  err.name = 'AbortError';
  return err;
}

function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(makeAbortError());
      return;
    }
    const timer = setTimeout(() => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * 核心语音转录客户端通信调度器（28s 单次超时 + 瞬态失败自动重试 1 次）
 */
export async function transcribeAudio(base64Audio, model = DEFAULT_ASR_MODEL, token = '', options = {}) {
  const callerSignal = options && options.signal ? options.signal : null;
  const timeoutMs = (options && options.timeoutMs > 0) ? options.timeoutMs : 28000;
  const maxAttempts = (options && options.maxAttempts >= 1) ? options.maxAttempts : 2;
  const retryDelayMs = (options && typeof options.retryDelayMs === 'number') ? options.retryDelayMs : 350;

  if (callerSignal && callerSignal.aborted) {
    throw makeAbortError();
  }

  const gateToken = token || state.token || localStorage.getItem(LS.token) || localStorage.getItem('zm.token') || '';
  const headers = {
    'Content-Type': 'application/json'
  };
  if (gateToken) {
    headers['X-Access-Token'] = gateToken;
    headers['Authorization'] = `Bearer ${gateToken}`;
  }
  const body = JSON.stringify({
    audio: base64Audio,
    model,
    format: 'wav'
  });

  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (callerSignal && callerSignal.aborted) {
      throw makeAbortError();
    }

    const hasModernSignal = typeof AbortSignal !== 'undefined'
      && typeof AbortSignal.timeout === 'function'
      && typeof AbortSignal.any === 'function';
    let fetchSignal;
    let attemptController = null;
    let timeoutId = null;
    let timedOut = false;
    const onCallerAbort = () => attemptController && attemptController.abort();

    if (hasModernSignal) {
      const timeoutSig = AbortSignal.timeout(timeoutMs);
      fetchSignal = callerSignal ? AbortSignal.any([callerSignal, timeoutSig]) : timeoutSig;
    } else {
      attemptController = new AbortController();
      timeoutId = setTimeout(() => {
        timedOut = true;
        attemptController.abort();
      }, timeoutMs);
      if (callerSignal && typeof callerSignal.addEventListener === 'function') {
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }
      fetchSignal = attemptController.signal;
    }

    try {
      const response = await fetch('/api/audio', {
        method: 'POST',
        headers,
        body,
        signal: fetchSignal
      });

      if (!response.ok) {
        let errDetail = '';
        let errCode = '';
        try {
          const errJson = await response.json();
          errDetail = errJson.error || errJson.detail || `HTTP ${response.status}`;
          errCode = errJson.code || '';
        } catch (_) {
          errDetail = `HTTP ${response.status}`;
        }

        const isRetryableStatus = response.status >= 500;
        const err = new Error(errDetail);
        err.status = response.status;
        err.code = errCode;
        lastErr = err;

        if (isRetryableStatus && attempt < maxAttempts && !(callerSignal && callerSignal.aborted)) {
          await sleepWithAbort(retryDelayMs, callerSignal);
          continue;
        }
        if (response.status === 504 || errCode === 'ASR_TIMEOUT') {
          throw new Error(t('errors.asrTimeout'));
        }
        throw err;
      }

      const data = await response.json();
      return {
        text: (typeof data.text === 'string' ? data.text : '') || '',
        notice: data.notice || ''
      };
    } catch (err) {
      if (callerSignal && callerSignal.aborted) {
        throw makeAbortError();
      }
      const rawMsg = (err && err.message) ? String(err.message) : String(err || '');
      const isTimeoutErr = timedOut || (err && (err.name === 'TimeoutError' || err.code === 'ASR_TIMEOUT'));
      const isNetworkErr = !isTimeoutErr && (
        (err && err.name === 'TypeError' && !err.status) || ASR_NETWORK_ERR_RE.test(rawMsg)
      );

      lastErr = err;
      if ((isTimeoutErr || isNetworkErr) && attempt < maxAttempts) {
        await sleepWithAbort(retryDelayMs, callerSignal);
        continue;
      }
      if (isTimeoutErr) {
        throw new Error(t('errors.asrTimeout'));
      }
      if (isNetworkErr) {
        throw new Error(t('errors.networkInterrupted'));
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (callerSignal && typeof callerSignal.removeEventListener === 'function') {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  throw lastErr || new Error(t('errors.asrTimeout'));
}

/**
 * 具有 VAD 强制静音切除、前置环形缓冲与能量感知的端侧录音机
 */
export class AudioRecorder {
  constructor(options = {}) {
    this.options = Object.assign({
      sampleRate: 16000,
      frameSize: 2048,           // 脚本处理器缓冲区大小
      preBufferMs: 250,          // 前置语音回溯环形缓冲（防止开头爆破音/清辅音被裁切）
      hangoverMs: 3000,          // 尾部静音悬挂窗口（3.0秒，充足容忍语流自然换气与思考停顿）
      minSpeechDurationMs: 300,  // 最短有效语音时长（低于此值视为误触取消）
      maxSpeechDurationMs: 60000,// 单次录音物理上限（60秒自动截断）
      noSpeechTimeoutMs: 6000,   // 首声无声超时门限（非按住模式下6秒未开口自动释放）
      manualMode: true           // 按住说话模式（默认由物理按键按下与释放全权掌控，禁用启发式静音提前掐断）
    }, options);

    this.state = 'idle'; // 'idle' | 'listening' | 'transcribing'
    this.audioCtx = null;
    this.stream = null;
    this.sourceNode = null;
    this.filterNode = null;
    this.processorNode = null;
    this.gainNode = null;

    // VAD 状态变量
    this.recordedChunks = [];
    this.speechStarted = false;
    this.speechStartIndex = -1;
    this.lastSpeechTime = 0;
    this.noiseFloor = 0.004; // 动态底噪初值
    this.preBuffer = [];     // 存储最近 250ms 的 16k Float32 帧
    this.maxPreBufferFrames = 0;
    this.noSpeechTimer = null;
    this.consecutiveSpeechFrames = 0;
    this.validSpeechFramesCount = 0;
    this.frameCount = 0;

    // 回调事件
    this.onStateChange = options.onStateChange || (() => { });
    this.onVolume = options.onVolume || (() => { });
    this.onTranscript = options.onTranscript || (() => { });
    this.onError = options.onError || (() => { });
    this.onNotice = options.onNotice || ((msg) => this.onError(msg));
  }

  setState(newState) {
    if (this.state !== newState) {
      this.state = newState;
      this.onStateChange(this.state);
    }
  }

  /**
   * 启动麦克风录音与 VAD 监听
   */
  async start() {
    if (this.state !== 'idle') return;

    try {
      // 1. 申请麦克风权限（优先采用单声道、回声消除与自动降噪，降级容灾兜底）
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch (_) {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      const inputSampleRate = this.audioCtx.sampleRate;
      this.sourceNode = this.audioCtx.createMediaStreamSource(this.stream);

      // 计算 250ms 对应的 16k 样本帧数
      const samplesPerFrame16k = Math.round(this.options.frameSize / (inputSampleRate / 16000));
      this.maxPreBufferFrames = Math.max(2, Math.ceil((16000 * (this.options.preBufferMs / 1000)) / samplesPerFrame16k));

      this.recordedChunks = [];
      this.startTime = Date.now();
      this.speechStarted = false;
      this.speechStartIndex = -1;
      this.lastSpeechTime = Date.now();
      this.lastSpeechIndex = -1;
      this.noiseFloor = 0.004;
      this.consecutiveSpeechFrames = 0;
      this.validSpeechFramesCount = 0;
      this.frameCount = 0;

      // 首声 6 秒无声超时看门狗硬件定时器（仅在非 manualMode 免提模式下生效）
      if (this.noSpeechTimer) clearTimeout(this.noSpeechTimer);
      if (!this.options.manualMode) {
        this.noSpeechTimer = setTimeout(() => {
          if (this.state === 'listening' && !this.speechStarted) {
            this.stop();
          }
        }, this.options.noSpeechTimeoutMs);
      }

      // 准备神经网络 VAD 状态（若用户启用了 Silero ONNX 引擎）
      if (state.vadEngine === 'silero-onnx') {
        sileroVAD.resetState();
        if (!sileroVAD.isReady()) {
          sileroVAD.loadModel().catch((err) => {
            console.warn('[AudioRecorder] Silero ONNX 暂未就绪，降级调度端侧能量 VAD:', err);
          });
        }
      }

      // 2. 创建音频处理节点（优先采用现代化 AudioWorkletNode 独立线程处理，规避 ScriptProcessor 废弃警告）
      let workletReady = false;
      if (this.audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          const workletCode = `
            class ZenAudioCaptureProcessor extends AudioWorkletProcessor {
              constructor() {
                super();
                this.bufferSize = 2048;
                this.buffer = new Float32Array(this.bufferSize);
                this.bufferIndex = 0;
              }
              process(inputs) {
                const input = inputs[0];
                if (input && input[0]) {
                  const channel = input[0];
                  for (let i = 0; i < channel.length; i++) {
                    this.buffer[this.bufferIndex++] = channel[i];
                    if (this.bufferIndex >= this.bufferSize) {
                      this.port.postMessage(this.buffer);
                      this.buffer = new Float32Array(this.bufferSize);
                      this.bufferIndex = 0;
                    }
                  }
                }
                return true;
              }
            }
            registerProcessor('zen-audio-capture', ZenAudioCaptureProcessor);
          `;
          const blob = new Blob([workletCode], { type: 'application/javascript' });
          const workletUrl = URL.createObjectURL(blob);
          await this.audioCtx.audioWorklet.addModule(workletUrl);
          URL.revokeObjectURL(workletUrl);

          this.processorNode = new AudioWorkletNode(this.audioCtx, 'zen-audio-capture');
          this.processorNode.port.onmessage = (e) => {
            this.processAudioFrame(e.data, inputSampleRate);
          };
          workletReady = true;
        } catch (workletErr) {
          console.warn('[AudioEngine] AudioWorklet init failed, falling back to ScriptProcessor:', workletErr);
          workletReady = false;
        }
      }

      if (!workletReady) {
        this.processorNode = this.audioCtx.createScriptProcessor(this.options.frameSize, 1, 1);
        this.processorNode.onaudioprocess = (e) => {
          this.processAudioFrame(e.inputBuffer.getChannelData(0), inputSampleRate);
        };
      }

      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = 0; // 静音本地监听，避免啸叫

      // 硬件级高通滤波器（85Hz Cutoff，Q=0.707 巴特沃斯响应）：
      // 物理级滤除麦克风直流偏置 (DC offset)、桌面机械共振及 50Hz/60Hz 工频市电底噪
      try {
        this.filterNode = this.audioCtx.createBiquadFilter();
        this.filterNode.type = 'highpass';
        this.filterNode.frequency.setValueAtTime(85, this.audioCtx.currentTime);
        this.filterNode.Q.setValueAtTime(0.707, this.audioCtx.currentTime);
        this.sourceNode.connect(this.filterNode);
        this.filterNode.connect(this.processorNode);
      } catch (filterErr) {
        console.warn('[AudioEngine] BiquadFilter highpass unavailable, bypassing:', filterErr);
        this.filterNode = null;
        this.sourceNode.connect(this.processorNode);
      }

      this.processorNode.connect(this.gainNode);
      this.gainNode.connect(this.audioCtx.destination);

      this.setState('listening');
    } catch (err) {
      this.cleanup();
      let friendlyMsg = state.lang === 'en' ? 'Cannot start voice input' : '无法启动语音输入';
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        friendlyMsg = state.lang === 'en'
          ? 'Microphone permission not granted. Please allow microphone access in your browser or system settings.'
          : '麦克风权限未开启，请在浏览器地址栏或系统设置中允许麦克风权限';
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        friendlyMsg = state.lang === 'en'
          ? 'No microphone device detected.'
          : '未检测到可用的麦克风硬件设备';
      } else if (err.name === 'NotReadableError') {
        friendlyMsg = state.lang === 'en'
          ? 'Microphone is currently in use by another application.'
          : '麦克风已被其他应用独占，无法访问';
      } else {
        friendlyMsg = state.lang === 'en'
          ? `Microphone initialization failed: ${err.message || String(err)}`
          : `麦克风初始化失败: ${err.message || String(err)}`;
      }
      this.onError(friendlyMsg);
    }
  }

  /**
   * 实时音频帧分析与 VAD 决策
   */
  processAudioFrame(inputData, inputSampleRate) {
    if (this.state !== 'listening') return;

    // 1. 统一重采样至 16kHz
    const frame16k = downsampleTo16k(inputData, inputSampleRate);

    // 2. 软件级二次均值去直流偏置（DC Mean Detrending）：将残存的硬件恒定电平偏移归零
    const len = frame16k.length;
    let frameSum = 0;
    for (let i = 0; i < len; i++) {
      frameSum += frame16k[i];
    }
    const frameMean = frameSum / len;
    for (let i = 0; i < len; i++) {
      frame16k[i] -= frameMean;
    }

    // 3. 计算当前去偏置帧的 RMS 能量
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += frame16k[i] * frame16k[i];
    }
    const rms = Math.sqrt(sum / len);

    // 归一化音量反馈 (0 - 1)
    const normalizedVol = Math.min(1, rms * 15);
    this.onVolume(normalizedVol);

    this.frameCount++;
    const now = Date.now();
    const frameCopy = new Float32Array(frame16k);
    this.recordedChunks.push(frameCopy);
    const currentIndex = this.recordedChunks.length - 1;

    // 4. VAD 人声检测决策
    const useOnnx = state.vadEngine === 'silero-onnx' && sileroVAD.isReady();

    if (useOnnx) {
      // 4A. Silero 深度神经网络引擎（异步推流至 ONNX Runtime WASM）
      sileroVAD.process(frame16k).then((vadRes) => {
        if (this.state !== 'listening') return;
        if (vadRes && vadRes.isSpeech) {
          if (!this.speechStarted) {
            this.speechStarted = true;
            if (this.noSpeechTimer) {
              clearTimeout(this.noSpeechTimer);
              this.noSpeechTimer = null;
            }
            this.speechStartIndex = Math.max(0, currentIndex - this.maxPreBufferFrames - 3);
          }
          this.lastSpeechTime = now;
          this.lastSpeechIndex = currentIndex;
          this.validSpeechFramesCount++;
        }
      }).catch((onnxErr) => {
        console.warn('[AudioRecorder] Silero ONNX 帧推流异常:', onnxErr);
      });
    } else {
      // 4B. 内置自适应能量 VAD（零外部依赖秒开兜底）
      const inWarmup = this.frameCount <= 10;
      if (inWarmup) {
        if (rms < 0.020) {
          this.noiseFloor = Math.max(this.noiseFloor, rms);
        }
      } else if (!this.speechStarted) {
        if (rms < 0.020) {
          this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05;
        }
      } else if (rms < this.noiseFloor * 1.5) {
        this.noiseFloor = this.noiseFloor * 0.98 + rms * 0.02;
      }

      const speechTriggerThreshold = Math.max(0.018, this.noiseFloor * 2.5);
      const speechHoldThreshold = Math.max(0.010, this.noiseFloor * 1.5);

      if (!inWarmup && rms > speechTriggerThreshold) {
        this.consecutiveSpeechFrames++;
        if (this.consecutiveSpeechFrames >= 2) {
          if (!this.speechStarted) {
            this.speechStarted = true;
            if (this.noSpeechTimer) {
              clearTimeout(this.noSpeechTimer);
              this.noSpeechTimer = null;
            }
            this.speechStartIndex = Math.max(0, currentIndex - this.maxPreBufferFrames - 2);
          }
          this.lastSpeechTime = now;
          this.lastSpeechIndex = currentIndex;
          this.validSpeechFramesCount++;
        }
      } else if (this.speechStarted && rms > speechHoldThreshold) {
        this.consecutiveSpeechFrames = 0;
        this.lastSpeechTime = now;
        this.lastSpeechIndex = currentIndex;
        this.validSpeechFramesCount++;
      } else {
        this.consecutiveSpeechFrames = 0;
      }
    }

    // 6. VAD 自动静音截断（人声出现后，若持续静音超过 hangoverMs，自动停止并识别；按住模式下禁用）
    if (!this.options.manualMode && this.speechStarted && (now - this.lastSpeechTime >= this.options.hangoverMs)) {
      this.stop();
      return;
    }

    // 7. 首声超时自愈：若开启录音后持续 6 秒完全未检测到发声，自动停止并释放麦克风硬件（按住模式下禁用）
    if (!this.options.manualMode && !this.speechStarted && (now - this.startTime >= this.options.noSpeechTimeoutMs)) {
      this.stop();
      return;
    }

    // 8. 超时物理上限（默认 60 秒自动收口）
    if (now - this.startTime >= this.options.maxSpeechDurationMs) {
      this.stop();
    }
  }

  /**
   * 手动或 VAD 自动结束录音，进入 ASR 识别流程
   */
  async stop() {
    if (this.state !== 'listening') return;

    let chunksToProcess = this.recordedChunks;
    const hadSpeech = this.speechStarted &&
      this.validSpeechFramesCount >= 2 &&
      this.speechStartIndex >= 0 &&
      this.lastSpeechIndex >= this.speechStartIndex;

    this.cleanup();

    // 1. 全程无声判定：如果 VAD 未捕获人声活动 (speechStarted === false) 或有效人声不足 6 帧 (~250ms)，
    // 说明用户未曾开口或仅为轻微杂音，直接优雅收口，绝对不向云端 ASR 发送无声垃圾载荷（规避 upstream HTTP 500 且省流省费用）
    if (!hadSpeech || !chunksToProcess || chunksToProcess.length === 0) {
      this.setState('idle');
      this.onVolume(0);
      this.onNotice(t('composer.voiceNoAudio') || (state.lang === 'en' ? 'No valid speech detected' : '未检测到有效声音输入'));
      return;
    }

    // 2. VAD 智能静音裁剪：切除头部长时间未说话的静音与尾部冗余静音
    const tailFrames = Math.max(8, Math.ceil(this.maxPreBufferFrames * 1.5));
    const endIndex = Math.min(chunksToProcess.length, this.lastSpeechIndex + tailFrames);
    chunksToProcess = chunksToProcess.slice(this.speechStartIndex, endIndex);

    // 3. 计算切除静音后的纯人声有效样本总量与持续时间
    let totalLength = 0;
    for (let i = 0; i < chunksToProcess.length; i++) {
      totalLength += chunksToProcess[i].length;
    }
    const effectiveSpeechDurationMs = (totalLength / 16000) * 1000;

    // 4. 录音过短判定（有效人声低于 300ms 视为轻微按键碰撞或环境杂音误触）
    if (effectiveSpeechDurationMs < this.options.minSpeechDurationMs) {
      this.setState('idle');
      this.onVolume(0);
      this.onNotice(state.lang === 'en' ? 'Voice input too short to recognize' : '声音过短，未识别到有效内容');
      return;
    }

    // 5. 唯有确认存在有效人声切片时，才进入 'transcribing' 转录状态并锁定 UI
    this.setState('transcribing');
    this.onVolume(0);

    try {
      // 合并 16k Float32 分块
      const fullBuffer = new Float32Array(totalLength);
      let offset = 0;
      for (let i = 0; i < chunksToProcess.length; i++) {
        fullBuffer.set(chunksToProcess[i], offset);
        offset += chunksToProcess[i].length;
      }

      // 编码为 16-Bit Linear PCM WAV 格式
      const wavArrayBuffer = encodeWAV(fullBuffer, 16000);
      const base64Audio = bufferToBase64(wavArrayBuffer);

      // 读取设置中的 ASR 模型
      const asrModel = state.asrModel || localStorage.getItem('zm.asr.model') || DEFAULT_ASR_MODEL;

      // 调用边缘网关完成语音转文字（支持取消信号、28s 超时与瞬态自动重试 1 次）
      this.transcribeController = typeof AbortController === 'function' ? new AbortController() : null;
      const result = await transcribeAudio(base64Audio, asrModel, '', {
        signal: this.transcribeController ? this.transcribeController.signal : undefined
      });
      this.transcribeController = null;

      this.setState('idle');
      this.onVolume(0);

      const transcript = typeof result === 'string' ? result : (result.text || '');
      const serverNotice = result && result.notice ? result.notice : '';

      if (transcript && transcript.trim()) {
        this.onTranscript(transcript.trim());
      } else if (serverNotice) {
        this.onNotice(serverNotice);
      } else {
        this.onNotice(state.lang === 'en' ? 'No text content recognized' : '未能识别到文字内容');
      }

    } catch (err) {
      this.transcribeController = null;
      if ((err && err.name === 'AbortError') || this.state === 'idle') {
        this.setState('idle');
        this.onVolume(0);
        return;
      }
      this.setState('idle');
      this.onVolume(0);
      this.onError(err.message || (state.lang === 'en' ? 'Speech-to-text processing failed' : '语音转文字处理失败'));
    }
  }

  /**
   * 中途取消录制或正在进行的转录，丢弃音频帧并中止在途请求
   */
  cancel() {
    if (this.transcribeController) {
      try { this.transcribeController.abort(); } catch (_) {}
      this.transcribeController = null;
    }
    this.cleanup();
    this.setState('idle');
    this.onVolume(0);
  }

  /**
   * 彻底释放 Web Audio 硬件资源与麦克风流
   */
  cleanup() {
    if (this.noSpeechTimer) {
      clearTimeout(this.noSpeechTimer);
      this.noSpeechTimer = null;
    }
    if (this.processorNode) {
      try {
        if (this.processorNode.port) {
          this.processorNode.port.onmessage = null;
          if (typeof this.processorNode.port.close === 'function') {
            this.processorNode.port.close();
          }
        }
        this.processorNode.onaudioprocess = null;
        this.processorNode.disconnect();
      } catch (_) { }
      this.processorNode = null;
    }
    if (this.filterNode) {
      try { this.filterNode.disconnect(); } catch (_) { }
      this.filterNode = null;
    }
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch (_) { }
      this.sourceNode = null;
    }
    if (this.gainNode) {
      try { this.gainNode.disconnect(); } catch (_) { }
      this.gainNode = null;
    }
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch (_) { }
      this.audioCtx = null;
    }
    if (this.stream) {
      try {
        this.stream.getTracks().forEach((track) => track.stop());
      } catch (_) { }
      this.stream = null;
    }
    this.recordedChunks = [];
    this.preBuffer = [];
  }
}

/* ---------- Voice Dictation UI & Waveform Visualizer Controller ---------- */
export function initVoiceDictation({ toast = () => {}, autoGrow = () => {}, syncSend = () => {}, onSend = () => {}, createRecorder = null } = {}) {
  const STOP_ICON_SVG = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2.5"></rect>
    </svg>
  `;
  const SEND_ICON_SVG = `
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <line x1="12" y1="19" x2="12" y2="5"></line>
      <polyline points="5 12 12 5 19 12"></polyline>
    </svg>
  `;
  const SPINNER_ICON_SVG = `
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" class="spin" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke-opacity="0.25"></circle>
      <path d="M12 3a9 9 0 0 1 9 9"></path>
    </svg>
  `;

  const getEl = (key, id) => el[key] || (typeof document !== "undefined" ? document.getElementById(id) : null);

  let recorder = null;
  let activeSeq = 0;
  let isDictating = false;
  let isTranscribing = false;
  let pendingAutoSend = false;
  let countdownTimer = null;
  let secondsElapsed = 0;

  // Scrolling dot-to-bar waveform state
  let waveSamples = [];
  let latestVol = 0;
  let smoothVol = 0;
  let waveRafId = null;
  let lastSamplePushAt = 0;
  let cachedWaveSize = { width: 240, height: 34 };
  let cachedIsLight = false;
  let waveResizeObserver = null;
  let observedWaveCanvas = null;
  const SAMPLE_INTERVAL_MS = 42; // ~24 samples/sec
  const MAX_RECORD_SECONDS = 60;

  function refreshWaveTheme() {
    cachedIsLight = typeof document !== "undefined"
      && document.documentElement
      && typeof document.documentElement.getAttribute === "function"
      && document.documentElement.getAttribute("data-theme") === "light";
  }

  function ensureWaveSizeObserver(canvas) {
    if (!canvas) return;
    if (observedWaveCanvas === canvas) return;
    if (waveResizeObserver && typeof waveResizeObserver.disconnect === "function") {
      try { waveResizeObserver.disconnect(); } catch (_) {}
      waveResizeObserver = null;
    }
    observedWaveCanvas = canvas;
    if (typeof ResizeObserver === "function") {
      waveResizeObserver = new ResizeObserver((entries) => {
        const entry = entries && entries[0];
        if (!entry || !entry.contentRect) return;
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        if (w > 0 && h > 0) cachedWaveSize = { width: w, height: h };
      });
      waveResizeObserver.observe(canvas);
    } else {
      const rect = typeof canvas.getBoundingClientRect === "function" ? canvas.getBoundingClientRect() : null;
      cachedWaveSize = {
        width: Math.max(1, Math.round((rect && rect.width) || canvas.width || 240)),
        height: Math.max(1, Math.round((rect && rect.height) || canvas.height || 34)),
      };
    }
  }

  function triggerHaptic(type = "start") {
    if (typeof window !== "undefined" && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics) {
      try {
        const Haptics = window.Capacitor.Plugins.Haptics;
        if (type === "start") Haptics.impact?.({ style: "Light" }).catch(() => {});
        else if (type === "cancel") Haptics.notification?.({ type: "Warning" }).catch(() => {});
        else Haptics.impact?.({ style: "Light" }).catch(() => {});
        return;
      } catch (_) {}
    }
    if (typeof navigator !== "undefined" && "vibrate" in navigator && typeof navigator.vibrate === "function") {
      try {
        if (type === "start") navigator.vibrate(25);
        else if (type === "cancel") navigator.vibrate([25, 25, 25]);
        else navigator.vibrate(20);
      } catch (_) {}
    }
  }

  function drawWaveform() {
    const canvas = getEl("voiceWaveCanvas", "voice-wave-canvas");
    if (!canvas || typeof canvas.getContext !== "function") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ensureWaveSizeObserver(canvas);
    const width = Math.max(1, cachedWaveSize.width || 240);
    const height = Math.max(1, cachedWaveSize.height || 34);
    const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const barWidth = 2;
    const gap = 2.5;
    const step = barWidth + gap;
    const slots = Math.max(1, Math.floor(width / step));
    const midY = height / 2;
    const maxBarH = Math.max(4, height - 6);
    const isLight = cachedIsLight;

    const startIdx = Math.max(0, waveSamples.length - slots);
    for (let i = 0; i < slots; i++) {
      const sampleIdx = waveSamples.length - slots + i;
      const amp = sampleIdx >= startIdx && sampleIdx >= 0 ? waveSamples[sampleIdx] : 0;
      const x = i * step;
      const isQuiet = amp < 0.06;
      const barH = isQuiet ? 2 : Math.max(4, Math.min(maxBarH, amp * maxBarH));
      const y = midY - barH / 2;

      if (isQuiet) {
        ctx.fillStyle = isLight ? "rgba(15, 23, 42, 0.22)" : "rgba(255, 255, 255, 0.22)";
      } else {
        const alpha = Math.min(0.95, 0.45 + amp * 0.55).toFixed(2);
        ctx.fillStyle = isLight ? `rgba(15, 23, 42, ${alpha})` : `rgba(255, 255, 255, ${alpha})`;
      }

      if (typeof ctx.roundRect === "function") {
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 1);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, barWidth, barH);
      }
    }
  }

  function startWaveLoop() {
    stopWaveLoop();
    waveSamples = [];
    latestVol = 0;
    smoothVol = 0;
    lastSamplePushAt = Date.now();
    refreshWaveTheme();
    drawWaveform();

    const prefersReduced = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    const tick = () => {
      if (!isDictating || isTranscribing || (typeof document !== "undefined" && document.hidden)) {
        waveRafId = null;
        return;
      }
      const now = Date.now();
      smoothVol = smoothVol * 0.55 + latestVol * 0.45;
      if (now - lastSamplePushAt >= SAMPLE_INTERVAL_MS) {
        waveSamples.push(Math.max(0, Math.min(1, smoothVol)));
        if (waveSamples.length > 400) waveSamples.shift();
        lastSamplePushAt = now;
      }
      drawWaveform();
      if (typeof requestAnimationFrame === "function") {
        waveRafId = requestAnimationFrame(tick);
      }
    };

    if (typeof document !== "undefined" && document.hidden) return;
    if (typeof requestAnimationFrame === "function") {
      waveRafId = requestAnimationFrame(tick);
    }
  }

  function stopWaveLoop() {
    if (waveRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(waveRafId);
    }
    waveRafId = null;
  }

  function stopCountdownTimer() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function startCountdownTimer(seq) {
    stopCountdownTimer();
    secondsElapsed = 0;
    const countdownEl = getEl("voiceCountdown", "voice-countdown");
    if (countdownEl) {
      countdownEl.classList.add("hide");
      countdownEl.textContent = "10s";
    }
    countdownTimer = setInterval(() => {
      if (seq !== activeSeq || !isDictating || isTranscribing) {
        stopCountdownTimer();
        return;
      }
      secondsElapsed++;
      const remaining = MAX_RECORD_SECONDS - secondsElapsed;
      if (remaining <= 10 && remaining > 0) {
        if (countdownEl) {
          countdownEl.textContent = `${remaining}s`;
          countdownEl.classList.remove("hide");
        }
      } else if (remaining <= 0) {
        stopCountdownTimer();
        if (countdownEl) countdownEl.classList.add("hide");
        stopAndTranscribe(false);
      }
    }, 1000);
  }

  function resetActionButtons() {
    const stopBtn = getEl("voiceStopBtn", "voice-stop-btn");
    const sendBtn = getEl("voiceSendBtn", "voice-send-btn");
    const transcribingLabel = getEl("voiceTranscribingLabel", "voice-transcribing-label");
    const countdownEl = getEl("voiceCountdown", "voice-countdown");
    if (stopBtn) {
      stopBtn.disabled = false;
      stopBtn.innerHTML = STOP_ICON_SVG;
    }
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.innerHTML = SEND_ICON_SVG;
    }
    if (transcribingLabel) transcribingLabel.classList.add("hide");
    if (countdownEl) countdownEl.classList.add("hide");
  }

  function exitDictationUI() {
    isDictating = false;
    isTranscribing = false;
    pendingAutoSend = false;
    stopWaveLoop();
    stopCountdownTimer();
    resetActionButtons();

    const composer = typeof document !== "undefined" ? document.getElementById("composer") : null;
    if (composer) {
      composer.classList.remove("is-dictating", "is-transcribing");
    }
    syncSend();
  }

  function enterTranscribingUI(autoSend) {
    isTranscribing = true;
    stopWaveLoop();
    stopCountdownTimer();

    const composer = typeof document !== "undefined" ? document.getElementById("composer") : null;
    if (composer) composer.classList.add("is-transcribing");

    const stopBtn = getEl("voiceStopBtn", "voice-stop-btn");
    const sendBtn = getEl("voiceSendBtn", "voice-send-btn");
    const transcribingLabel = getEl("voiceTranscribingLabel", "voice-transcribing-label");
    const countdownEl = getEl("voiceCountdown", "voice-countdown");
    if (countdownEl) countdownEl.classList.add("hide");
    if (transcribingLabel) transcribingLabel.classList.remove("hide");
    if (stopBtn) {
      stopBtn.disabled = true;
      stopBtn.innerHTML = autoSend ? STOP_ICON_SVG : SPINNER_ICON_SVG;
    }
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.innerHTML = autoSend ? SPINNER_ICON_SVG : SEND_ICON_SVG;
    }
  }

  function buildRecorderForSession(seq) {
    const callbacks = {
      manualMode: true,
      onStateChange: (recState) => {
        if (seq !== activeSeq) return;
        if (recState === "transcribing" && !isTranscribing) {
          enterTranscribingUI(pendingAutoSend);
        }
      },
      onVolume: (vol) => {
        if (seq !== activeSeq || isTranscribing) return;
        latestVol = Math.max(0, Math.min(1, Number(vol) || 0));
      },
      onTranscript: (text) => {
        if (seq !== activeSeq) return;
        const shouldSend = pendingAutoSend;
        exitDictationUI();
        const trimmed = (text || "").trim();
        if (el.input && trimmed) {
          const cur = (el.input.value || "").trim();
          el.input.value = (cur ? cur + " " : "") + trimmed;
          if (typeof el.input.dispatchEvent === "function") {
            const ev = typeof Event === "function" ? new Event("input", { bubbles: true }) : { type: "input" };
            el.input.dispatchEvent(ev);
          }
          autoGrow();
          syncSend();
          if (shouldSend) {
            onSend();
          } else if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => {
              autoGrow();
              syncSend();
              try {
                if (typeof window !== "undefined" && window.innerWidth > 768 && typeof el.input.focus === "function") {
                  el.input.focus();
                }
                el.input.selectionStart = el.input.selectionEnd = el.input.value.length;
              } catch (_) {}
            });
          } else {
            try {
              if (typeof window !== "undefined" && window.innerWidth > 768 && typeof el.input.focus === "function") {
                el.input.focus();
              }
              el.input.selectionStart = el.input.selectionEnd = el.input.value.length;
            } catch (_) {}
          }
        }
      },
      onNotice: (msg) => {
        if (seq !== activeSeq) return;
        exitDictationUI();
        if (msg) toast(msg, "info");
      },
      onError: (err) => {
        if (seq !== activeSeq) return;
        exitDictationUI();
        if (err) toast(err, "error");
      }
    };

    return typeof createRecorder === "function" ? createRecorder(callbacks) : new AudioRecorder(callbacks);
  }

  function startDictation() {
    if (isDictating || isTranscribing) return;
    const seq = ++activeSeq;
    isDictating = true;
    isTranscribing = false;
    pendingAutoSend = false;
    resetActionButtons();

    const composer = typeof document !== "undefined" ? document.getElementById("composer") : null;
    if (composer) {
      composer.classList.add("is-dictating");
      composer.classList.remove("is-transcribing");
    }

    triggerHaptic("start");
    startWaveLoop();
    startCountdownTimer(seq);

    recorder = buildRecorderForSession(seq);
    Promise.resolve(recorder.start()).catch((err) => {
      if (seq !== activeSeq) return;
      exitDictationUI();
      toast((err && err.message) || String(err), "error");
    });
  }

  function cancelDictation() {
    if (!isDictating && !isTranscribing) return;
    activeSeq++;
    const rec = recorder;
    recorder = null;
    exitDictationUI();
    triggerHaptic("cancel");
    if (rec && typeof rec.cancel === "function") {
      try { rec.cancel(); } catch (_) {}
    }
  }

  function stopAndTranscribe(autoSend) {
    if (!isDictating || isTranscribing || !recorder) return;
    const seq = activeSeq;
    const rec = recorder;
    pendingAutoSend = !!autoSend;
    triggerHaptic("finish");
    enterTranscribingUI(pendingAutoSend);
    Promise.resolve(rec.stop()).catch((err) => {
      if (seq !== activeSeq) return;
      exitDictationUI();
      toast((err && err.message) || String(err), "error");
    });
  }

  const voiceBtn = getEl("voiceBtn", "voice-btn");
  const cancelBtn = getEl("voiceCancelBtn", "voice-cancel-btn");
  const stopBtn = getEl("voiceStopBtn", "voice-stop-btn");
  const sendBtn = getEl("voiceSendBtn", "voice-send-btn");

  if (voiceBtn) voiceBtn.addEventListener("click", startDictation);
  if (cancelBtn) cancelBtn.addEventListener("click", cancelDictation);
  if (stopBtn) stopBtn.addEventListener("click", () => stopAndTranscribe(false));
  if (sendBtn) sendBtn.addEventListener("click", () => stopAndTranscribe(true));

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", (e) => {
      if (e && e.key === "Escape" && (isDictating || isTranscribing)) {
        if (typeof e.preventDefault === "function") e.preventDefault();
        cancelDictation();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopWaveLoop();
      } else if (isDictating && !isTranscribing && waveRafId === null) {
        refreshWaveTheme();
        startWaveLoop();
      }
    });
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", () => {
      if (isDictating || isTranscribing) {
        cancelDictation();
      }
      if (waveResizeObserver && typeof waveResizeObserver.disconnect === "function") {
        try { waveResizeObserver.disconnect(); } catch (_) {}
        waveResizeObserver = null;
        observedWaveCanvas = null;
      }
    });
  }

  return {
    startDictation,
    cancelDictation,
    stopAndTranscribe,
    isActive: () => isDictating || isTranscribing,
  };
}
